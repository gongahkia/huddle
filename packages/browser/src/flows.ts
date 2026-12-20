import type {Anchor,CollaborationAdapter,Context,Flow,FlowDetail,FlowStep,JourneyStep,Scope,Thread,ThreadStatus,UpdateFlow} from '../../shared/src/collaboration';
import {resolveAnchor} from './anchor';
import type {LocalStore} from './storage';
import type {Icon} from './ui';
// ADR 0003 part C widget views: flows, triage board and journey trail. Kept out of engine.ts so parallel parts merge cleanly.
type El = <K extends keyof HTMLElementTagNameMap>(tag: K,text?: string,cls?: string) => HTMLElementTagNameMap[K];
export type ViewsHost = {
  adapter: CollaborationAdapter; scope(): Scope; call<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T>; signal: AbortSignal;
  capability(name: 'flows' | 'triage' | 'journey'): boolean; ready(): boolean; store(): LocalStore | undefined; context(): Context;
  captured(): {page: string; pageUrl: string}; redact(value: string,field: string): string; excluded(element: Element): boolean; within(event: Event): boolean;
  el: El; button(text: string,run: () => void,cls?: string): HTMLButtonElement; action(label: string,name: Icon,run: () => void,compact?: boolean,cls?: string): HTMLButtonElement;
  render(): void; expand(): void; error(value: unknown): void; notice(text: string): void; refresh(): void; open(thread: Thread): void;
  compose(anchor?: Anchor): Anchor | undefined; pick(done: (anchor: Anchor) => void): void; highlight(element: Element): void;
  capture?: (signal: AbortSignal) => Promise<string | undefined>; // per-step screenshot seam: returns an uploaded attachment id (ADR 0003 B)
};
type View = 'comments' | 'flows' | 'board';
type Link = {anchor: Anchor; flowId: string; flowStepId?: string};
const STATUS: Record<ThreadStatus,string> = {open: 'Open',in_progress: 'In progress',resolved: 'Resolved'};
const BANDS = [['','All widths'],['narrow','Narrow ≤640px'],['medium','Medium 641–1024px'],['wide','Wide >1024px'],['unknown','Unknown width']] as const;
const band = (thread: Thread) => {const width = thread.anchor.viewport?.width; return width === undefined ? 'unknown' : width <= 640 ? 'narrow' : width <= 1024 ? 'medium' : 'wide';};
const plain = (page: string) => page.split(/[?#]/)[0] || '/';
const input = (step: FlowStep) => ({id: step.id,page: step.page,pageUrl: step.pageUrl,title: step.title,...(step.anchor ? {anchor: step.anchor} : {}),...(step.threadId ? {threadId: step.threadId} : {})});
export function createViews(host: ViewsHost) {
  let view: View = 'comments', flows: Flow[] = [], detail: FlowDetail | undefined, board: Thread[] | undefined, boardMore = false, busy = false, name = '', sequence = 0, link: Link | undefined;
  let filter = {flow: '',page: '',assignee: '',band: ''}, trail: JourneyStep[] = [], draft: {anchor: Anchor; steps: JourneyStep[]; off?: boolean} | undefined, journeyOpen = false;
  const {el} = host, key = () => crypto.randomUUID();
  const heading = () => [...document.querySelectorAll('h1')].find(node => !host.excluded(node) && (node.checkVisibility?.() ?? !!node.getClientRects().length))?.textContent?.replace(/\s+/g,' ').trim();
  const recording = () => host.store()?.read<{id: string; name: string}>('flow-recording');
  const run = async (work: (stamp: number) => Promise<void>) => {
    if (busy) return; busy = true; const stamp = sequence; host.render();
    try {await work(stamp);} catch (value) {if (stamp === sequence) host.error(value);} finally {if (stamp === sequence) {busy = false; host.render();}}
  };
  // journey: in-memory, this tab only; page paths without query or fragment, labels of clicked controls only, never typed values.
  const record = (step: Omit<JourneyStep,'at'>) => {if (!host.capability('journey') && host.ready()) {trail = []; return;} trail.push({...step,at: new Date().toISOString()}); trail = trail.slice(-20);};
  window.addEventListener('click',event => {
    if (host.within(event)) return; const target = event.composedPath().find(node => node instanceof Element) as Element | undefined;
    const control = target?.closest('a,button,summary,[role=button],[role=link],[role=tab],[role=menuitem]');
    if (!control || host.excluded(control) || control.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])')) return;
    const label = (control.getAttribute('aria-label') || control.textContent || '').replace(/\s+/g,' ').trim().slice(0,80);
    if (label) record({page: plain(host.redact(host.context().page,'page')),action: 'click',label: host.redact(label,'journey.label')});
  },{capture: true,signal: host.signal});
  function navigated() {const page = plain(host.redact(host.context().page,'page')), last = trail.at(-1); if (last?.action !== 'navigate' || last.page !== page) record({page,action: 'navigate'});}
  async function loadFlows(stamp: number) {const page = await host.call(signal => host.adapter.listFlows!(host.scope(),{limit: 50},signal)); if (stamp === sequence && Array.isArray(page.items)) flows = page.items.slice(0,50);}
  async function loadDetail(id: string,stamp: number) {const result = await host.call(signal => host.adapter.flow!(host.scope(),id,signal)); if (stamp === sequence && result?.flow?.id === id && Array.isArray(result.flow.steps)) detail = result;}
  async function loadBoard(stamp: number) {
    const statuses: ThreadStatus[] = host.capability('triage') ? ['open','in_progress','resolved'] : ['open','resolved'], items: Thread[] = []; let more = false;
    for (const status of statuses) {const page = await host.call(signal => host.adapter.list(host.scope(),{status,limit: 50,...(filter.flow ? {flowId: filter.flow} : {})},signal)); if (Array.isArray(page.items)) items.push(...page.items.slice(0,50)); more ||= page.nextCursor !== null;}
    if (stamp === sequence) {board = items; boardMore = more;}
    if (host.capability('flows') && stamp === sequence) await loadFlows(stamp);
  }
  const available = () => !!host.adapter.listFlows && host.capability('flows');
  function show(next: View) {view = next; detail = undefined; void run(stamp => next === 'flows' ? loadFlows(stamp) : next === 'board' ? loadBoard(stamp) : Promise.resolve());}
  async function change(flow: Flow,patch: {status?: ThreadStatus; steps?: UpdateFlow['steps']},stamp: number) {
    const result = await host.call(signal => host.adapter.updateFlow!(host.scope(),flow.id,{idempotencyKey: key(),expectedVersion: flow.version,...patch},signal));
    if (stamp === sequence) {detail = result; flows = flows.map(item => item.id === flow.id ? result.flow : item); host.refresh();}
  }
  async function step(anchor?: Anchor) {
    const active = recording(); if (!active) return;
    await run(async stamp => {
      const context = host.captured(), attachmentId = await host.capture?.(host.signal), title = host.redact((anchor?.label || heading() || document.title || context.page).slice(0,1000),'flow.title');
      await loadDetail(active.id,stamp); if (!detail) return;
      await change(detail.flow,{steps: [...detail.flow.steps.map(input),{page: context.page,pageUrl: context.pageUrl,title,...(anchor ? {anchor} : {}),...(attachmentId ? {attachmentId} : {})}]},stamp);
      host.notice(`Added step ${detail.flow.steps.length} to “${detail.flow.name}”.`);
    });
  }
  function start() {
    const title = name.trim(); if (!title) return;
    void run(async stamp => {
      const context = host.captured(), result = await host.call(signal => host.adapter.createFlow!(host.scope(),{idempotencyKey: key(),name: title.slice(0,1000),steps: [{page: context.page,pageUrl: context.pageUrl,title: host.redact((heading() || document.title || context.page).slice(0,1000),'flow.title')}]},signal));
      if (stamp !== sequence) return; name = ''; detail = result; flows = [result.flow,...flows]; host.store()?.write('flow-recording',{id: result.flow.id,name: result.flow.name}); host.notice(`Recording “${result.flow.name}”. Add pages as you navigate.`); host.refresh();
    });
  }
  function focus(target: FlowStep) {
    if (target.page !== host.context().page) {
      const url = new URL(target.pageUrl); if (url.origin !== location.origin) {host.notice('This step is on another site. Open it from its page URL.'); return;}
      host.store()?.write('flow-focus',{flowId: detail!.flow.id,stepId: target.id}); location.assign(url.href); return;
    }
    const found = target.anchor ? resolveAnchor(target.anchor) : undefined;
    if (found?.element && !host.excluded(found.element)) {found.element.scrollIntoView({block: 'center',behavior: 'instant'}); host.highlight(found.element);}
    const index = detail!.flow.steps.indexOf(target); host.notice(`Step ${index + 1} of ${detail!.flow.steps.length}: ${target.title}`);
  }
  // after a same-origin step navigation, reopen the flow at that step
  async function resume() {
    const store = host.store(), pending = store?.read<{flowId: string; stepId: string}>('flow-focus',60000); if (!pending || !available()) return; store!.remove('flow-focus');
    view = 'flows'; host.expand(); await run(async stamp => {await loadDetail(pending.flowId,stamp); const target = detail?.flow.steps.find(item => item.id === pending.stepId); if (target) requestAnimationFrame(() => focus(target));});
  }
  function select(label: string,id: string,options: readonly (readonly [string,string])[],value: string,changed: (value: string) => void) {
    const wrap = el('label',label),node = el('select'); node.id = id; node.setAttribute('aria-label',label); wrap.htmlFor = id; for (const [option,text] of options) node.append(new Option(text,option)); node.value = value; node.disabled = busy; node.addEventListener('change',() => changed(node.value)); wrap.append(node); return wrap;
  }
  const statuses = (): [ThreadStatus,string][] => (host.capability('triage') ? ['open','in_progress','resolved'] as const : ['open','resolved'] as const).map(value => [value,STATUS[value]]);
  function tabs(content: HTMLElement) {
    const names: [View,string][] = [['comments','Comments'],...(available() ? [['flows','Flows']] as [View,string][] : []),...(host.capability('triage') ? [['board','Board']] as [View,string][] : [])];
    if (names.length < 2) {view = 'comments'; return;}
    const bar = el('div',undefined,'row view-tabs'); bar.setAttribute('role','group'); bar.setAttribute('aria-label','Feedback views');
    for (const [value,label] of names) {const tab = host.action(label,value === 'comments' ? 'bubble' : value,() => show(value),true,view === value ? 'primary' : ''); tab.id = 'huddle-view-'+value; tab.setAttribute('aria-pressed',String(view === value)); bar.append(tab);}
    content.append(bar);
  }
  function banner(content: HTMLElement) {
    const active = recording(); if (!active || !available()) return;
    const box = el('div',undefined,'notice recording'), text = el('p',`Recording flow “${active.name}”`); text.setAttribute('role','status');
    const row = el('div',undefined,'row'); row.append(host.button('Add this page',() => {void step();}),host.button('Add pinned step',() => host.pick(anchor => {void step(anchor);})),host.button('Stop recording',() => {host.store()?.remove('flow-recording'); host.render();},'quiet'));
    box.append(text,row); content.append(box);
  }
  function renderFlows(content: HTMLElement) {
    if (detail) return renderDetail(content,detail);
    const form = el('form'),label = el('label','New flow name'),field = el('input'); field.id = 'huddle-flow-name'; label.htmlFor = field.id; field.maxLength = 200; field.value = name; field.placeholder = 'Checkout, onboarding…'; field.addEventListener('input',() => {name = field.value;});
    const submit = el('button','Start flow from this page','primary'); submit.type = 'submit'; submit.disabled = busy; submit.id = 'huddle-start-flow'; form.append(label,field,submit); form.addEventListener('submit',event => {event.preventDefault(); start();}); content.append(form);
    for (const flow of flows) {const card = host.button('',() => {void run(stamp => loadDetail(flow.id,stamp));},'thread'); card.id = 'huddle-flow-'+encodeURIComponent(flow.id); card.append(el('strong',flow.name),el('small',` · ${flow.steps.length} ${flow.steps.length === 1 ? 'step' : 'steps'} · ${STATUS[flow.status] || 'Open'}`)); content.append(card);}
    if (!flows.length) content.append(el('p',busy ? 'Loading flows…' : 'No flows yet. Start one, then add each page as you walk through the journey.','muted'));
  }
  function renderDetail(content: HTMLElement,current: FlowDetail) {
    const {flow} = current, here = flow.steps.findIndex(item => item.page === host.context().page);
    content.append(host.action('Back to flows','back',() => {detail = undefined; show('flows');},false,'quiet'));
    const box = el('div',undefined,'target'); box.append(el('h3',flow.name)); if (flow.description) box.append(el('p',flow.description));
    box.append(select('Flow status','huddle-flow-status',statuses(),flow.status,value => {void run(stamp => change(flow,{status: value as ThreadStatus},stamp));}));
    const actions = el('div',undefined,'thread-actions');
    if (here > 0) actions.append(host.button('← Previous step',() => focus(flow.steps[here - 1])));
    if (here >= 0 && here < flow.steps.length - 1) actions.append(host.button('Next step →',() => focus(flow.steps[here + 1])));
    if (here < 0 && flow.steps.length) actions.append(host.action('Start walkthrough','locate',() => focus(flow.steps[0]),false));
    if (here >= 0) actions.append(host.action('Comment on this step','comment',() => {const target = flow.steps[here], anchor = host.compose(target.anchor && resolveAnchor(target.anchor).element ? target.anchor : undefined); if (anchor) link = {anchor,flowId: flow.id,flowStepId: target.id};},false));
    const discussion = current.threads.find(item => item.id === flow.threadId);
    if (discussion) actions.append(host.action(`Flow discussion (${discussion.commentCount})`,'bubble',() => host.open(discussion),false));
    actions.append(host.action(recording()?.id === flow.id ? 'Recording this flow' : 'Record more steps','pin',() => {host.store()?.write('flow-recording',{id: flow.id,name: flow.name}); host.render();},false));
    box.append(actions); content.append(box);
    const list = el('ol',undefined,'flow-steps'); list.setAttribute('aria-label','Flow steps');
    for (const [index,item] of flow.steps.entries()) {
      const row = el('li',undefined,index === here ? 'current' : ''), threads = current.threads.filter(thread => thread.flowStepId === item.id || thread.id === item.threadId);
      if (index === here) row.setAttribute('aria-current','step');
      row.append(el('strong',`${index + 1}. ${item.title}`),el('small',` ${item.page}${threads.length ? ` · ${threads.length} ${threads.length === 1 ? 'thread' : 'threads'}` : ''}${item.attachment ? ' · screenshot' : ''}`));
      const tools = el('div',undefined,'row'), move = (to: number) => {const steps = flow.steps.map(input); steps.splice(to,0,...steps.splice(index,1)); void run(stamp => change(flow,{steps},stamp));};
      const id = (node: HTMLElement,name: string) => {node.id = `huddle-step-${index}-${name}`; tools.append(node);}, open = host.button('Open',() => focus(item)); open.setAttribute('aria-label',`Open step ${index + 1}: ${item.title}`); id(open,'open');
      if (index > 0) {const up = host.button('Up',() => move(index - 1)); up.setAttribute('aria-label',`Move step ${index + 1} up`); id(up,'up');}
      if (index < flow.steps.length - 1) {const down = host.button('Down',() => move(index + 1)); down.setAttribute('aria-label',`Move step ${index + 1} down`); id(down,'down');}
      const remove = host.button('Remove',() => {void run(stamp => change(flow,{steps: flow.steps.filter(other => other !== item).map(input)},stamp));}); remove.setAttribute('aria-label',`Remove step ${index + 1}`); id(remove,'remove');
      for (const thread of threads) {const open = host.button(thread.anchor.label,() => host.open(thread),'quiet'); open.setAttribute('aria-label',`Open thread ${thread.anchor.label}`); id(open,'thread-'+encodeURIComponent(thread.id));}
      row.append(tools); list.append(row);
    }
    content.append(list);
  }
  function renderBoard(content: HTMLElement) {
    const items = board || [], pages = [...new Set(items.map(item => item.page))], people = [...new Map(items.flatMap(item => item.assignee ? [[item.assignee.id,item.assignee.name] as const] : [])).entries()];
    const filters = el('div',undefined,'board-filters');
    if (available()) filters.append(select('Flow','huddle-board-flow',[['','All flows'],...flows.map(flow => [flow.id,flow.name] as const)],filter.flow,value => {filter = {...filter,flow: value}; show('board');}));
    filters.append(select('Page','huddle-board-page',[['','All pages'],...pages.map(page => [page,page] as const)],filter.page,value => {filter = {...filter,page: value}; host.render();}),
      select('Assignee','huddle-board-assignee',[['','Anyone'],['none','Unassigned'],...people],filter.assignee,value => {filter = {...filter,assignee: value}; host.render();}),
      select('Viewport width','huddle-board-band',BANDS,filter.band,value => {filter = {...filter,band: value}; host.render();}));
    content.append(filters);
    const shown = items.filter(item => (!filter.page || item.page === filter.page) && (!filter.assignee || (filter.assignee === 'none' ? !item.assignee : item.assignee?.id === filter.assignee)) && (!filter.band || band(item) === filter.band));
    for (const [status,label] of statuses()) {
      const column = el('section',undefined,'board-column'), heading = el('h3',`${label} (${shown.filter(item => item.status === status).length})`); heading.id = 'huddle-board-'+status; column.setAttribute('aria-labelledby',heading.id); column.append(heading);
      for (const thread of shown.filter(item => item.status === status)) {
        const card = el('div',undefined,'board-card'), open = host.button(thread.anchor.label,() => host.open(thread),'quiet'); open.setAttribute('aria-label',`Open thread ${thread.anchor.label}`); open.id = 'huddle-board-open-'+encodeURIComponent(thread.id);
        card.append(open,el('small',`${thread.page}${thread.assignee ? ' · '+thread.assignee.name : ''} · ${thread.commentCount} ${thread.commentCount === 1 ? 'comment' : 'comments'}`));
        card.append(select(`Status: ${thread.anchor.label}`,'huddle-status-'+encodeURIComponent(thread.id),statuses(),thread.status,value => {void run(async stamp => {await host.call(signal => host.adapter.update(host.scope(),thread.id,{idempotencyKey: key(),expectedVersion: thread.version,status: value as ThreadStatus},signal)); host.refresh(); await loadBoard(stamp);});}));
        column.append(card);
      }
      content.append(column);
    }
    if (!board) content.append(el('p','Loading board…','muted')); else if (boardMore) content.append(el('p','Showing the 50 most recent threads per status.','muted'));
  }
  return {
    tabs,banner,navigated,resume,
    render(content: HTMLElement): boolean {if (view === 'flows' && available()) renderFlows(content); else if (view === 'board' && host.capability('triage')) renderBoard(content); else return false; return true;},
    // journey in the composer: a per-draft copy the reviewer can trim before posting
    composer(tools: HTMLElement,form: HTMLElement,anchor: Anchor) {
      if (link && link.anchor === anchor) {const flow = detail?.flow.id === link.flowId ? detail.flow : flows.find(item => item.id === link!.flowId); if (flow) form.append(el('p',`Flow: ${flow.name}${link.flowStepId ? ' · step '+(flow.steps.findIndex(item => item.id === link!.flowStepId) + 1) : ''}`,'muted'));}
      if (!host.capability('journey')) return; if (draft?.anchor !== anchor) draft = {anchor,steps: [...trail]}; if (!draft.steps.length) return;
      const count = draft.steps.length, wrap = el('div',undefined,'journey'), label = el('label'), check = el('input'), box = el('details',undefined,'journey-steps'), summary = el('summary',String(count));
      check.type = 'checkbox'; check.id = 'huddle-journey-attach'; check.checked = !draft.off; check.addEventListener('change',() => {draft!.off = !check.checked;}); label.append(check,'Attach journey');
      summary.id = 'huddle-journey'; summary.setAttribute('aria-label',`Show ${count} journey ${count === 1 ? 'step' : 'steps'}`); summary.title = 'Show journey steps'; box.open = journeyOpen; box.addEventListener('toggle',() => {if (box.isConnected) journeyOpen = box.open;}); box.append(summary);
      const pop = el('div',undefined,'journey-pop');
      const list = el('ol'); for (const [index,item] of draft.steps.entries()) {const row = el('li',item.action === 'click' ? `Clicked “${item.label}” on ${item.page}` : `Viewed ${item.page}`), remove = host.button('Remove',() => {draft!.steps.splice(index,1); host.render();},'quiet'); remove.setAttribute('aria-label',`Remove journey step ${index + 1}`); remove.id = 'huddle-journey-remove-'+index; row.append(remove); list.append(row);}
      pop.append(list,el('small','Pages and clicked labels only. Nothing you typed is recorded.')); box.append(pop); wrap.append(label,box); tools.append(wrap);
    },
    extras(anchor: Anchor) {return {...(link?.anchor === anchor ? {flowId: link.flowId,...(link.flowStepId ? {flowStepId: link.flowStepId} : {})} : {}),...(host.capability('journey') && draft?.anchor === anchor && draft.steps.length && !draft.off ? {journey: draft.steps} : {})};},
    thread(box: HTMLElement,thread: Thread) {
      const flow = thread.flowId ? flows.find(item => item.id === thread.flowId) || (detail?.flow.id === thread.flowId ? detail.flow : undefined) : undefined;
      if (thread.flowId && available()) box.append(host.button(flow ? `Open flow “${flow.name}”` : 'Open flow',() => {view = 'flows'; void run(stamp => loadDetail(thread.flowId!,stamp)); host.open(thread);},'quiet'));
      if (thread.journey?.length) {const trailBox = el('details',undefined,'journey'), list = el('ol'); trailBox.append(el('summary',`Journey (${thread.journey.length} steps)`)); for (const item of thread.journey) list.append(el('li',item.action === 'click' ? `Clicked “${item.label || ''}” on ${item.page}` : `Viewed ${item.page}`)); trailBox.append(list); box.append(trailBox);}
    },
    saved() {link = undefined; draft = undefined;},
    async refresh() {const stamp = sequence; try {if (view === 'flows' && available()) {if (detail) await loadDetail(detail.flow.id,stamp); else await loadFlows(stamp);} else if (view === 'board' && host.capability('triage')) await loadBoard(stamp);} catch (value) {if (stamp === sequence) host.error(value);}},
    reset() {sequence++; busy = false; view = 'comments'; flows = []; detail = undefined; board = undefined; link = undefined; draft = undefined;},
    forget() {trail = []; draft = undefined;},
  };
}
