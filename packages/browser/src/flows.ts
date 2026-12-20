import type {Anchor,CollaborationAdapter,Context,Flow,FlowDetail,FlowStep,JourneyStep,Scope,Thread,ThreadStatus,UpdateFlow} from '../../shared/src/collaboration';
import {resolveAnchor} from './anchor';
import type {LocalStore} from './storage';
import {icon,type Icon} from './ui';
type Glyph = Icon | 'up' | 'down' | 'play' | 'stop';
// ADR 0003 part C widget views: flows and journey trail. Kept out of engine.ts so parallel parts merge cleanly.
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
type View = 'comments' | 'flows';
type Link = {anchor: Anchor; flowId: string; flowStepId?: string};
const STATUS: Record<ThreadStatus,string> = {open: 'Open',in_progress: 'In progress',resolved: 'Resolved'};
const plain = (page: string) => page.split(/[?#]/)[0] || '/';
const input = (step: FlowStep) => ({id: step.id,page: step.page,pageUrl: step.pageUrl,title: step.title,...(step.anchor ? {anchor: step.anchor} : {}),...(step.threadId ? {threadId: step.threadId} : {})});
export const css = `.recording{background:var(--huddle-hover,#e3f0ea);padding:6px 6px 6px 12px}.recording .row{flex-wrap:nowrap;gap:8px}.recording p{flex:1;margin:0;font-weight:700;font-size:13px}.rec{width:8px;height:8px;border-radius:50%;background:#c0392b;flex-shrink:0}.recording .action,.recording-tools button,.flow-actions button,.flow-form .row button{font-size:12px;min-height:30px;padding:4px 10px}.recording-tools,.flow-actions{gap:8px;margin:8px 0}#huddle-new-flow{font-size:13px;min-height:32px;padding:4px 12px;margin-bottom:10px}.flow-card .icon{width:16px;height:16px}.flow-card .title{gap:8px}.flow-card strong{flex:1}.flow-form label{font-weight:700;font-size:13px}.flow-form .row{margin-top:10px;gap:8px}.walk{margin:4px 0 10px;background:var(--huddle-hover,#e3f0ea);font-weight:700;font-size:13px}.flow-steps{padding:0;list-style:none;margin:8px 0;display:flex;flex-direction:column;gap:8px}.flow-steps li{position:relative;display:flex;flex-wrap:wrap;align-items:center;border:1px solid var(--huddle-line,#e2e9e5);border-radius:10px;background:var(--huddle-surface,#fff);overflow-wrap:anywhere}.step-open{flex:1;min-width:0;display:flex;align-items:center;gap:10px;border:0;background:none;text-align:left;padding:8px 10px;min-height:44px}.step-open strong{display:block;font-weight:400;font-size:13px}.step-open small{display:block;font-size:11px;color:var(--huddle-muted,#5d706d)}.num{display:grid;place-items:center;width:20px;height:20px;border-radius:50%;background:var(--huddle-hover,#e3f0ea);font-size:11px;font-weight:700;flex-shrink:0}.step-tools{gap:0;padding-right:6px;flex-wrap:nowrap}.step-tools .icon-button{width:24px;height:24px;min-height:24px;padding:5px;border:0;opacity:.5}.flow-steps li:is(:hover,:focus-within) .step-tools .icon-button{opacity:1}.icon.up{transform:rotate(90deg)}.icon.down{transform:rotate(-90deg)}.icon.play{transform:rotate(90deg)}.icon.stop{display:inline-block;width:9px;height:9px;border:1.5px solid;border-radius:2px}.step-threads{width:100%;padding:0 10px 8px 40px;gap:4px}.step-threads button{font-size:12px;min-height:26px;padding:2px 6px}#huddle-flow-status{flex:1}.target>label{display:flex;align-items:center;gap:10px;font-size:12px;color:var(--huddle-muted,#5d706d)}.flow-steps li.current{border-color:var(--huddle-accent,#175f4c);box-shadow:inset 3px 0 0 var(--huddle-accent,#175f4c)}.journey ol{padding-left:18px;font-size:12px}.journey li{overflow-wrap:anywhere}.journey li .icon-button{width:22px;height:22px;min-height:22px;padding:4px;margin-left:4px;vertical-align:middle}.journey code{font-size:11.5px}.composer-tools .journey{flex:1;display:flex;align-items:center;gap:6px;min-width:0}.journey label{display:flex;align-items:center;gap:6px;margin:0;font-weight:400;font-size:13px}.journey input{width:16px;height:16px;margin:0;accent-color:var(--huddle-accent,#175f4c)}.journey-steps summary{list-style:none;display:inline-flex;align-items:center;height:20px;min-width:20px;padding:0 4px 0 7px;border-radius:10px;background:var(--huddle-badge-background,#e3f0ea);color:var(--huddle-accent,#175f4c);font-weight:700;font-size:12px;cursor:pointer;font-variant-numeric:tabular-nums}.journey-steps summary::-webkit-details-marker{display:none}.journey-steps summary::after{content:'';width:5px;height:5px;margin:0 3px 3px 5px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(45deg);transition:transform .18s}.journey-steps[open] summary::after{transform:rotate(-135deg);margin-bottom:-2px}.journey-pop{z-index:3;margin-top:6px;padding:10px 12px;background:var(--huddle-surface,#fff);border:1px solid var(--huddle-border,#cdd8d4);border-radius:12px;box-shadow:0 10px 32px #15382d26;font-size:12px}:is(.composer-card,.composer-box) .journey-pop{position:absolute;left:10px;right:10px;top:calc(100% + 6px);margin:0}.journey-steps[open] .journey-pop{animation:huddle-pop .22s cubic-bezier(.2,.8,.2,1);transform-origin:20% 0}.journey-pop ol{margin:0 0 6px;padding-left:18px}`; // loaded with this chunk, outside the core budget
export function createViews(host: ViewsHost) {
  let view: View = 'comments', flows: Flow[] = [], detail: FlowDetail | undefined, busy = false, name = '', sequence = 0, link: Link | undefined;
  let trail: JourneyStep[] = [], draft: {anchor: Anchor; steps: JourneyStep[]; off?: boolean} | undefined, journeyOpen = false, naming = false;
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
  const available = () => !!host.adapter.listFlows && host.capability('flows');
  function show(next: View) {view = next; detail = undefined; void run(stamp => next === 'flows' ? loadFlows(stamp) : Promise.resolve());}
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
      if (stamp !== sequence) return; name = ''; naming = false; detail = result; flows = [result.flow,...flows]; host.store()?.write('flow-recording',{id: result.flow.id,name: result.flow.name}); host.notice(`Recording “${result.flow.name}”. Add pages as you navigate.`); host.refresh();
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
    const names: [View,string][] = [['comments','Comments'],...(available() ? [['flows','Flows']] as [View,string][] : [])];
    if (names.length < 2) {view = 'comments'; return;}
    const bar = el('div',undefined,'row view-tabs'); bar.setAttribute('role','group'); bar.setAttribute('aria-label','Feedback views');
    for (const [value,label] of names) {const tab = host.action(label,value === 'comments' ? 'bubble' : value,() => show(value),true,view === value ? 'primary' : ''); tab.id = 'huddle-view-'+value; tab.setAttribute('aria-pressed',String(view === value)); bar.append(tab);}
    content.append(bar);
  }
  const act = (label: string,name: Glyph,work: () => void,compact = true,cls = '') => {const node = host.action(label,'close',work,compact,cls); const glyph = name === 'stop' ? el('span',undefined,'icon stop') : icon(name === 'play' ? 'send' : name === 'up' || name === 'down' ? 'back' : name); glyph.classList.add(name); node.firstElementChild!.replaceWith(glyph); return node;}; // reuse core icons, turned by CSS
  const dot = (status: ThreadStatus) => {const node = el('span',undefined,'status-dot'); node.dataset.status = status; node.setAttribute('role','img'); node.setAttribute('aria-label',STATUS[status] || 'Open'); return node;};
  function banner(content: HTMLElement) {
    const active = recording(); if (!active || !available()) return;
    const box = el('div',undefined,'notice recording'), head = el('div',undefined,'row'), text = el('p',`Recording flow “${active.name}”`); text.setAttribute('role','status');
    head.append(el('span',undefined,'rec'),text,act('Stop recording','stop',() => {host.store()?.remove('flow-recording'); host.render();},false)); box.append(head); content.append(box);
    const row = el('div',undefined,'row recording-tools'); row.append(host.button('Add this page',() => {void step();}),host.action('Add pinned step','pin',() => host.pick(anchor => {void step(anchor);}),false)); content.append(row);
  }
  function renderFlows(content: HTMLElement) {
    if (detail) return renderDetail(content,detail);
    if (naming) {
      const form = el('form',undefined,'flow-form'),label = el('label','New flow name'),field = el('input'); field.id = 'huddle-flow-name'; label.htmlFor = field.id; field.maxLength = 200; field.value = name; field.placeholder = 'Checkout, onboarding…'; field.addEventListener('input',() => {name = field.value;});
      const submit = el('button','Start flow from this page','primary'), row = el('div',undefined,'row'); submit.type = 'submit'; submit.disabled = busy; submit.id = 'huddle-start-flow'; row.append(submit,host.button('Cancel',() => {naming = false; name = ''; host.render();}));
      form.append(label,field,row); form.addEventListener('submit',event => {event.preventDefault(); start();}); content.append(form); requestAnimationFrame(() => field.isConnected && field.focus()); return;
    }
    const begin = host.action('Start flow from this page','plus',() => {naming = true; host.render();},false); begin.id = 'huddle-new-flow'; content.append(begin);
    for (const flow of flows) {const card = host.button('',() => {void run(stamp => loadDetail(flow.id,stamp));},'thread flow-card'), title = el('div',undefined,'row title'); card.id = 'huddle-flow-'+encodeURIComponent(flow.id); title.append(icon('flows'),el('strong',flow.name),dot(flow.status)); card.append(title,el('small',`${flow.steps.length} ${flow.steps.length === 1 ? 'step' : 'steps'} · ${flow.createdBy.name}`)); content.append(card);}
    if (!flows.length) content.append(el('p',busy ? 'Loading flows…' : 'No flows yet. Start one, then add each page as you walk through the journey.','muted empty-state'));
  }
  function renderDetail(content: HTMLElement,current: FlowDetail) {
    const {flow} = current, here = flow.steps.findIndex(item => item.page === host.context().page), walking = here >= 0;
    content.append(host.action('Back to flows','back',() => {detail = undefined; show('flows');},false,'quiet'));
    if (walking) content.append(el('p',`Flow: ${flow.name} · step ${here + 1} of ${flow.steps.length}`,'notice walk'));
    else {
      const box = el('div',undefined,'target'), head = el('div',undefined,'row thread-head'); head.append(dot(flow.status),el('h3',flow.name)); box.append(head); if (flow.description) box.append(el('p',flow.description,'muted'));
      box.append(select('Flow status','huddle-flow-status',statuses(),flow.status,value => {void run(stamp => change(flow,{status: value as ThreadStatus},stamp));})); content.append(box);
    }
    const list = el('ol',undefined,'flow-steps'); list.setAttribute('aria-label','Flow steps');
    for (const [index,item] of flow.steps.entries()) {
      const row = el('li',undefined,index === here ? 'current' : ''), threads = current.threads.filter(thread => thread.flowStepId === item.id || thread.id === item.threadId);
      if (index === here) row.setAttribute('aria-current','step');
      const open = host.button('',() => focus(item),'step-open'), text = el('span'); open.id = `huddle-step-${index}-open`; open.setAttribute('aria-label',`Open step ${index + 1}: ${item.title}`);
      text.append(el('strong',item.title),el('small',`${item.page}${item.anchor ? ' · pinned' : ''}${threads.length ? ` · ${threads.length} ${threads.length === 1 ? 'thread' : 'threads'}` : ''}${item.attachment ? ' · screenshot' : ''}`)); open.append(el('span',String(index + 1),'num'),text); row.append(open);
      const tools = el('div',undefined,'row step-tools'), move = (to: number) => {const steps = flow.steps.map(input); steps.splice(to,0,...steps.splice(index,1)); void run(stamp => change(flow,{steps},stamp));};
      const tool = (label: string,name: Glyph,work: () => void,id: string) => {const node = act(label,name,work); node.id = `huddle-step-${index}-${id}`; node.disabled = busy; tools.append(node);};
      if (index > 0) tool(`Move step ${index + 1} up`,'up',() => move(index - 1),'up');
      if (index < flow.steps.length - 1) tool(`Move step ${index + 1} down`,'down',() => move(index + 1),'down');
      tool(`Remove step ${index + 1}`,'close',() => {void run(stamp => change(flow,{steps: flow.steps.filter(other => other !== item).map(input)},stamp));},'remove'); row.append(tools);
      if (threads.length) {const links = el('div',undefined,'row step-threads'); for (const thread of threads) {const node = host.button(thread.anchor.label,() => host.open(thread),'quiet'); node.id = `huddle-step-${index}-thread-`+encodeURIComponent(thread.id); node.setAttribute('aria-label',`Open thread ${thread.anchor.label}`); links.append(node);} row.append(links);}
      list.append(row);
    }
    content.append(list);
    const actions = el('div',undefined,'row flow-actions');
    if (walking) {
      if (here > 0) actions.append(host.button('← Previous step',() => focus(flow.steps[here - 1])));
      if (here < flow.steps.length - 1) actions.append(host.button('Next step →',() => focus(flow.steps[here + 1]),'primary'));
      actions.append(host.action('Comment on this step','bubble',() => {const target = flow.steps[here], anchor = host.compose(target.anchor && resolveAnchor(target.anchor).element ? target.anchor : undefined); if (anchor) link = {anchor,flowId: flow.id,flowStepId: target.id};},false));
    } else if (flow.steps.length) actions.append(act('Start walkthrough','play',() => focus(flow.steps[0]),false,'primary'));
    if (recording()?.id !== flow.id) actions.append(host.button('Record more steps',() => {host.store()?.write('flow-recording',{id: flow.id,name: flow.name}); host.render();}));
    const discussion = current.threads.find(item => item.id === flow.threadId);
    if (discussion) actions.append(host.button(`Flow discussion (${discussion.commentCount})`,() => host.open(discussion),'quiet'));
    content.append(actions);
  }
  return {
    tabs,banner,navigated,resume,
    render(content: HTMLElement): boolean {if (view === 'flows' && available()) renderFlows(content); else return false; return true;},
    // journey in the composer: a per-draft copy the reviewer can trim before posting
    composer(tools: HTMLElement,form: HTMLElement,anchor: Anchor) {
      if (link && link.anchor === anchor) {const flow = detail?.flow.id === link.flowId ? detail.flow : flows.find(item => item.id === link!.flowId); if (flow) form.prepend(el('span',`Flow: ${flow.name}${link.flowStepId ? ' · step '+(flow.steps.findIndex(item => item.id === link!.flowStepId) + 1) : ''}`,'tag'));}
      if (!host.capability('journey')) return; if (draft?.anchor !== anchor) draft = {anchor,steps: [...trail]}; if (!draft.steps.length) return;
      const count = draft.steps.length, wrap = el('div',undefined,'journey'), label = el('label'), check = el('input'), box = el('details',undefined,'journey-steps'), summary = el('summary',String(count));
      check.type = 'checkbox'; check.id = 'huddle-journey-attach'; check.checked = !draft.off; check.addEventListener('change',() => {draft!.off = !check.checked;}); label.append(check,'Attach journey');
      summary.id = 'huddle-journey'; summary.setAttribute('aria-label',`Show ${count} journey ${count === 1 ? 'step' : 'steps'}`); summary.title = 'Show journey steps'; box.open = journeyOpen; box.addEventListener('toggle',() => {if (box.isConnected) journeyOpen = box.open;}); box.append(summary);
      const pop = el('div',undefined,'journey-pop');
      const list = el('ol'); for (const [index,item] of draft.steps.entries()) {const row = el('li'), remove = host.action(`Remove journey step ${index + 1}`,'close',() => {draft!.steps.splice(index,1); host.render();}); remove.id = 'huddle-journey-remove-'+index; if (item.action === 'click') row.append(`Clicked “${item.label}”`); else {row.append('Opened ',el('code',item.page)); if (item.page === plain(host.redact(host.context().page,'page'))) row.append(el('span',' (this page)','muted'));} row.append(remove); list.append(row);}
      pop.append(list); box.append(pop); wrap.append(label,box); tools.append(wrap);
    },
    extras(anchor: Anchor) {return {...(link?.anchor === anchor ? {flowId: link.flowId,...(link.flowStepId ? {flowStepId: link.flowStepId} : {})} : {}),...(host.capability('journey') && draft?.anchor === anchor && draft.steps.length && !draft.off ? {journey: draft.steps} : {})};},
    thread(box: HTMLElement,thread: Thread) {
      const flow = thread.flowId ? flows.find(item => item.id === thread.flowId) || (detail?.flow.id === thread.flowId ? detail.flow : undefined) : undefined;
      if (thread.flowId && available()) box.append(host.button(flow ? `Open flow “${flow.name}”` : 'Open flow',() => {view = 'flows'; void run(stamp => loadDetail(thread.flowId!,stamp)); host.open(thread);},'quiet'));
      if (thread.journey?.length) {const trailBox = el('details',undefined,'journey'), list = el('ol'); trailBox.append(el('summary',`Journey (${thread.journey.length} steps)`)); for (const item of thread.journey) list.append(el('li',item.action === 'click' ? `Clicked “${item.label || ''}” on ${item.page}` : `Viewed ${item.page}`)); trailBox.append(list); box.append(trailBox);}
    },
    saved() {link = undefined; draft = undefined;},
    async refresh() {const stamp = sequence; try {if (view === 'flows' && available()) {if (detail) await loadDetail(detail.flow.id,stamp); else await loadFlows(stamp);}} catch (value) {if (stamp === sequence) host.error(value);}},
    reset() {sequence++; busy = false; view = 'comments'; flows = []; detail = undefined; link = undefined; draft = undefined;},
    forget() {trail = []; draft = undefined;},
  };
}
