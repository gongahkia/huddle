import {COMMENT_COLORS,type Capabilities,type CommentColor,type Anchor,type Context,type Detail,type Identity,type History as HistoryRecord,type Session,type Thread,type Update} from '../../shared/src/collaboration';
import {isCollaborationError,CollaborationError} from '../../shared/src/collaboration';
import {anchorWarnings,buildAnchor,opaque,pageAnchor,pathOf,pickTarget,regionAnchor,resolveAnchor,sameOriginFrames,viewportRect,type ResolvedAnchor} from './anchor';
import {LocalStore,MemoryStorage,remainderAfterSave,requestTracker} from './storage';
import {operation} from './operations';
import {validateOptions,type HuddleOptions} from './options';
import {styles} from './styles';
import type {createTransfers} from './transfers';
import {excerpt,icon,markMentions,type Icon} from './ui';
import {placePin} from './pin-layout';
import type * as Mentions from './mentions';
import {createPresentation} from './presentation';
import {ago,createCommentUi} from './comment-ui';
import {createAttachments} from './attachments-ui';
import type {createViews} from './flows';
import {loadFlows,loadMentions,loadTransfers} from './chunks';
export type {HuddleOptions} from './options';
export type {Anchor,Context as ReviewContext} from '../../shared/src/collaboration';
export type Huddle = {open(): void; collapse(): void; close(): void; updateContext(context: Partial<Pick<HuddleOptions,'workspace' | 'environment' | 'release'>>): void; destroy(): void};
const instances = new WeakMap<Document,{controller: Huddle; settings: HuddleOptions; owner?: symbol}>();
type CapturedContext = Omit<Context,'workspace' | 'environment'>;
type Draft = {body: string; mentions: string[]; anchor?: Anchor; threadId?: string; context?: CapturedContext; color?:CommentColor; mentionNames?:Record<string,string>};
export function mount(options: HuddleOptions): Huddle {return mountForOwner(options);}
export function mountForOwner(options: HuddleOptions,owner?: symbol): Huddle {
  if (typeof document === 'undefined' || typeof window === 'undefined') throw new Error('Mount Huddle in a browser lifecycle hook after hydration, not during server rendering.');
  validateOptions(options);
  const settings = {...options}, adapter = settings.adapter;
  const prior = instances.get(document);
  if (prior) {
    if (prior.owner !== owner) throw new Error('Huddle is already owned by another integration. Remove that installation before mounting a helper.');
    if ((Object.keys({...prior.settings,...settings}) as (keyof HuddleOptions)[]).some(key => prior.settings[key] !== settings[key])) throw new Error('Huddle is already mounted with different settings. Destroy it before changing the installation.');
    return prior.controller;
  }
  if (document.querySelector('[data-huddle-root]')) throw new Error('Another copy of Huddle is already mounted. Install the widget once per page.');
  const life = new AbortController(), memory = new MemoryStorage();
  let preferenceStorage:Storage|null=memory;if(settings.persistence==='disabled')preferenceStorage=null;else if(!settings.persistence||settings.persistence==='local'){try{preferenceStorage=window.localStorage;}catch{/* use memory */}}
  const preferences=new LocalStore(JSON.stringify([settings.namespace,'presentation']),preferenceStorage,memory);
  let uiLife=new AbortController(),uiSignal=AbortSignal.any([life.signal,uiLife.signal]);
  let mentions:typeof Mentions|undefined,mentionsLoad:Promise<void>|undefined,composerCleanup:(()=>void)|undefined,motion=false,color:CommentColor='green';const mentionNames=new Map<string,string>();
  let contextLife = new AbortController(), epoch = 0, session: Session | undefined, members: Identity[] = [];
  let memberCursor:string | undefined, memberNext:string | null = null, memberSearch = '', appliedMemberSearch = '', memberLoading = false, memberLoaded = false, memberSequence = 0;
  let draftContext: CapturedContext | undefined;
  let onboardingStore:LocalStore|undefined,onboarded=false,editingName=false,nameValue='',nameFieldSeen=false;
  const needsOnboarding=()=>!!settings.onDisplayNameChange&&!onboarded;
  let opened = settings.launcher!=='hidden', destroyed = false, pinning = false, reattach = false, busy = false, loading = false, detailLoading = false, connecting = false, stale = false;
  let collapsed = opened, scopeExpanded = false, previewId: string | undefined, previewHovered = false, previewTimer: ReturnType<typeof setTimeout> | undefined;
  const pinNodes = new Map<string,HTMLButtonElement>();
  let threads: Thread[] = [], selected: Detail | undefined, anchor: Anchor | undefined, body = '', mentionIds: string[] = [];
  let error = '', notice = '', allPages = false, resolved = false, filtersOpen = false, nextCursor: string | null = null, cursor: string | undefined;
  let listCursor: string | undefined, commentCursor: string | undefined, historyCursor: string | undefined;
  let assignmentExpanded=false,historyExpanded = false, contextExpanded = false, historyEntry:string | undefined, pendingFocus:string | undefined;
  let loadSequence = 0, detailSequence = 0, pollTimer: ReturnType<typeof setTimeout> | undefined, polling = false, pollAttempt = 0;
  let unsubscribe: (() => void) | undefined, subscriptionLife: AbortController | undefined, updateQueued = false;
  let store: LocalStore | undefined, seen: Record<string,string> = {}, draftKey = '', restoredTarget = '', opener: HTMLElement | null = null;
  const scope = () => ({workspace: settings.workspace,environment: settings.environment});
  let currentContext = getContext(), geometryFrame = 0, resolveFrame = 0, resolutions = new Map<string,ResolvedAnchor>();
  const requests = requestTracker(() => store ? {store,key: `request:${draftKey}`} : undefined);
  const updates = requestTracker(() => store ? {store,key: `update:${draftKey}`} : undefined);
  const host = document.createElement('div'); host.dataset.huddleRoot = ''; host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none';
  const shadow = host.attachShadow({mode: 'open'}), style = document.createElement('style'); style.textContent = styles; if (settings.styleNonce) style.nonce = settings.styleNonce;
  const surface = document.createElement('div'); surface.className = 'surface'; surface.setAttribute('popover','manual');
  const ui = document.createElement('div'), pins = document.createElement('div'), highlight = document.createElement('div'); highlight.className = 'highlight'; highlight.hidden = true;
  const shields = document.createElement('div'); let pinLife: AbortController | undefined, pressed: {element: Element; x: number; y: number} | undefined; const watched = new WeakSet<Window>();
  const preview = document.createElement('div'); preview.className = 'pin-preview'; preview.id = 'huddle-pin-preview'; preview.setAttribute('role','tooltip'); preview.hidden = true;
  preview.addEventListener('pointerenter',() => {previewHovered = true; clearTimeout(previewTimer);}); preview.addEventListener('pointerleave',() => {previewHovered = false; deferHidePreview();});
  const presentation=createPresentation(surface,life.signal,preferences);
  ui.className='ui-layer';surface.append(pins,shields,highlight,ui,preview); shadow.append(style,surface); document.documentElement.append(host);
  const call = <T>(run: (signal: AbortSignal) => Promise<T>) => operation(run,AbortSignal.any([life.signal,contextLife.signal]),settings.requestTimeoutMs);
  const active = () => opened && !destroyed && document.visibilityState !== 'hidden';
  const capability = (name: keyof Capabilities) => !!session?.capabilities[name] && settings.capabilities?.[name] !== false;
  function topLayer() {try {if(typeof surface.showPopover === 'function') {if(!surface.matches(':popover-open')) surface.showPopover(); return;}} catch { /* use the fixed host when native top-layer entry is unavailable */ } surface.removeAttribute('popover');}
  function notify(value: unknown) {try {settings.onError?.(value instanceof Error ? value : new Error('Review could not complete this action.'));} catch { /* host diagnostics must not break navigation */ }}
  function redact(value: string,field: string) {const result = settings.redact ? settings.redact(value,field) : value; if (typeof result !== 'string') throw new Error('The redaction hook must return a string.'); return result;}
  function capturedAnchor(anchor:Anchor) {const result = {...anchor}; for(const key of ['selector','label','quote','tag','stableKey','context'] as const) if(result[key] !== undefined) result[key] = redact(result[key]!,`anchor.${key}`); for(const key of ['frames','shadowHosts'] as const) if(result[key]) result[key] = result[key]!.map(item => redact(item,`anchor.${key}`)); return result;}
  function getContext(): Context {
    const url = new URL(location.href); url.username = ''; url.password = '';
    for (const name of [...url.searchParams.keys()]) if (!settings.allowedQueryParameters?.includes(name)) url.searchParams.delete(name);
    if (!settings.includeHash) url.hash = '';
    let page = `${url.pathname}${url.search}${url.hash}`;
    try {const custom = settings.pageIdentity?.(new URL(url)); if (typeof custom === 'string' && custom.length > 0 && custom.length <= 4096) page = custom;} catch (value) {notify(value);}
    return {...scope(),page,pageUrl: url.href,release: settings.release};
  }
  function setupStorage() {
    if (!session) return;mentionNames.clear();
    let storage: Storage | null = memory;
    if (settings.persistence === 'disabled') storage = null;
    else if (!settings.persistence || settings.persistence === 'local') {try {storage = window.localStorage;} catch { /* memory fallback */ }}
    store = new LocalStore(JSON.stringify([settings.namespace,settings.workspace,session.actor.id,settings.environment]),storage,settings.persistence === 'disabled' ? undefined : memory);
    onboardingStore=new LocalStore(JSON.stringify([settings.namespace,'reviewer-onboarding',session.actor.id]),preferenceStorage||memory,memory);onboarded=onboardingStore.read<boolean>('complete',Infinity)===true;
    const preferred=store.read<CommentColor>('comment-color');if(COMMENT_COLORS.includes(preferred!))color=preferred!;
    seen = store.read<Record<string,string>>('seen') || {}; draftKey = `draft:${currentContext.page}`;
    const draft = store.read<Draft>(draftKey);
    if (draft && typeof draft.body === 'string') {body = draft.body.slice(0,3000); mentionIds = capability('mentions') && Array.isArray(draft.mentions) ? draft.mentions.slice(0,30) : []; anchor = draft.anchor; draftContext = draft.context;if(draft.color&&COMMENT_COLORS.includes(draft.color))color=draft.color;for(const [id,name] of Object.entries(draft.mentionNames||{}))if(typeof name==='string'&&name.length<=1000&&draft.mentions.includes(id))mentionNames.set(id,name); restoredTarget = draft.threadId || ''; notice = 'Restored your unsent comment from this device.';}
  }
  function persistDraft() {
    if (!store || !session) return;
    if (!body.trim()) {store.remove(draftKey); return;}
    store.write(draftKey,{body,mentions: mentionIds,color,mentionNames:Object.fromEntries(mentionIds.map(id=>[id,mentionNames.get(id)||members.find(member=>member.id===id)?.name||'Selected member'])),anchor,context: draftContext,threadId: anchor ? undefined : selected?.thread.id} satisfies Draft);
  }
  const latestText = (t: Thread) => t.latestComment?.deletedAt ? 'Comment deleted' : t.latestComment?.body || '';
  function unread(t: Thread) {return !!t.latestComment && t.latestComment.author.id !== session?.actor.id && seen[t.id] !== t.latestComment.id;}
  function markRead(t: Thread) {if (t.latestComment) {seen[t.id] = t.latestComment.id; seen = Object.fromEntries(Object.entries(seen).slice(-1000)); store?.write('seen',seen);}}
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K,text?: string,cls?: string) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node;};
  function button(text: string,action: () => void,cls = '') {const node = el('button',text,cls); node.type = 'button'; if(text) node.id = 'huddle-action-'+text.toLowerCase().replace(/[^a-z0-9]+/g,'-'); node.disabled = busy || loading || detailLoading || memberLoading; node.addEventListener('click',action,cls==='pin'?undefined:{signal:uiSignal}); return node;}
  function action(label: string,name: Icon,run: () => void,compact = true,cls = '') {const node = button(label,run,`action ${compact ? 'icon-button' : ''} ${cls}`); node.replaceChildren(icon(name),el('span',label,compact ? 'sr-only' : undefined)); node.setAttribute('aria-label',label); node.title = label; return node;}
  function link(text: string,href: string) {const node = el('a',text); try {const url = new URL(href); if (['http:','https:'].includes(url.protocol) && !url.username && !url.password) {node.href = url.href; node.target = '_blank'; node.rel = 'noopener noreferrer';}} catch { /* imported URLs remain inert */ } return node;}
  function stopUpdates() {clearTimeout(pollTimer); pollTimer = undefined; subscriptionLife?.abort(); subscriptionLife = undefined; const cleanup = unsubscribe; unsubscribe = undefined; try {cleanup?.();} catch (value) {notify(value);}}
  function invalidate() {stopUpdates(); contextLife.abort(); contextLife = new AbortController(); epoch++; loadSequence++; detailSequence++; memberSequence++; memberLoading = false; polling = false; connecting = false; busy = false; loading = detailLoading = false; transfers?.cancel();}
  function clearPrivate() {commentUi.reset();views?.reset();views?.forget();assignmentExpanded=false;contextExpanded=false;onboardingStore=undefined;onboarded=false;editingName=false;nameValue='';nameFieldSeen=false;mentionNames.clear();color='green';requests.forget(); updates.forget(); session = undefined; members = []; memberCursor = undefined; memberNext = null; memberSearch = appliedMemberSearch = ''; memberLoaded = false; transfers?.reset(); threads = []; selected = undefined; anchor = undefined; body = ''; mentionIds = []; shots.clear(); draftContext = undefined; store = undefined; seen = {}; restoredTarget = ''; resolutions.clear(); clearPins(); pinning = false; highlight.hidden = true;}
  function setError(value: unknown) {
    if (destroyed || (value instanceof Error && value.name === 'AbortError')) return;
    notify(value); error = isCollaborationError(value) ? value.message : 'Review could not complete this action. Your draft is kept.';
    if (isCollaborationError(value) && ['unauthenticated','forbidden'].includes(value.code)) {persistDraft(); invalidate(); clearPrivate(); notice = 'Review access is unavailable. Sign in through this application or contact your team.';}
    render();
  }
  let transfers: ReturnType<typeof createTransfers> | undefined, transfersLoading = false, pinAfterName = false, noticeUntil = 0;
  const transferHost: Parameters<typeof createTransfers>[0] = ({adapter,scope,parentSignal:() => AbortSignal.any([life.signal,contextLife.signal]),authorized:resolveSession,storage:() => store,render,error:setError,report:notify,updated:() => {void refresh().catch(() => {});},directory:directoryControls,canMapMembers:() => capability('directory') && !!adapter.directory,attachments:() => attaching(),members:() => members,environments:settings.exportEnvironments,uploadBytes:settings.transferLimits?.uploadBytes,downloadBytes:settings.transferLimits?.downloadBytes,timeoutMs:settings.requestTimeoutMs});
  const shots = createAttachments({adapter,scope,call,layer:surface,hide:hidden => {host.style.visibility = hidden ? 'hidden' : '';},skip:node => node === host || node.matches('[data-huddle-root]'),mask:node => {try {return node.matches('[data-huddle-exclude],[data-feedback-ui],input[type=password]') || !!settings.excludeElement?.(node);} catch {return true;}},render,focus:id => shadow.getElementById(id)?.focus(),error:setError,signal:life.signal});
  const attaching = () => capability('attachments') && !!adapter.uploadAttachment && !!adapter.attachment;
  // ADR 0003 part A controls live in comment-ui.ts; the engine only supplies lifecycle hooks
  const commentUi = createCommentUi({adapter,scope,call,actor:() => session?.actor.id,can:capability,epoch:() => epoch,signal:() => uiSignal,el,action,button,render,error:setError,status:text => {notice = text;},focus:id => shadow.getElementById(id)?.focus(),open:thread => {void chooseThread(thread.id,thread);},card:(thread,hit) => threadCard(thread,hit),avatar,
    async applied(detail) {if (selected?.thread.id === detail.thread.id) {if (commentCursor || historyCursor) await loadDetail(detail.thread.id).catch(() => {}); else selected = detail; markRead(detail.thread);} await refresh().catch(() => {});}});
  let pickStep: ((anchor: Anchor) => void) | undefined, highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let views: ReturnType<typeof createViews> | undefined;
  const viewsHost: Parameters<typeof createViews>[0] = ({adapter,scope,call,signal:life.signal,capability,ready:() => !!session,store:() => store,context:() => currentContext,captured:() => {const context = capturedContext(); return {page:context.page,pageUrl:context.pageUrl};},redact,excluded,within:event => pinning || event.composedPath().includes(host),
    el,button,action,render,expand:() => {if(opened && collapsed) {collapsed = false; render();}},error:setError,notice:text => {notice = text; render();},refresh:() => {void refresh().catch(() => {});},open:thread => {void chooseThread(thread.id,thread);},
    compose:target => {pageComment(); if(target && anchor) {anchor = capturedAnchor(target); render();} return anchor;},pick:done => {startPin(false); pickStep = done; render();},
    highlight:element => {const rect = element.getBoundingClientRect(); highlight.hidden = false; Object.assign(highlight.style,{left:`${rect.left}px`,top:`${rect.top}px`,width:`${rect.width}px`,height:`${rect.height}px`}); clearTimeout(highlightTimer); highlightTimer = setTimeout(() => {if(!pinning) highlight.hidden = true;},1600);}});
  function note(text: string,kind: 'info'|'warn'|'error'|'done') {const node = el('p',undefined,'notice '+kind); node.setAttribute('role',kind === 'error' ? 'alert' : 'status'); node.append(icon(kind === 'error' ? 'warning' : kind === 'warn' ? 'reopen' : kind === 'done' ? 'check' : 'info'),el('span',text)); return node;}
  function sheet(css: string) {const node = document.createElement('style'); node.textContent = css; if (settings.styleNonce) node.nonce = settings.styleNonce; shadow.append(node);} // lazy chunks bring their own rules
  function openTransfers() {persistDraft(); if(transfers) {transfers.open(); return;} if(transfersLoading) return; transfersLoading = true; void loadTransfers().then(module => {if(destroyed) return; sheet(module.css); transfers ??= module.createTransfers(transferHost); transfers.open();},setError).finally(() => {transfersLoading = false;});}
  function loadViews() {if(views || !(['flows','triage','journey'] as const).some(name => settings.capabilities?.[name] !== false)) return; void loadFlows().then(module => {if(destroyed || views) return; sheet(module.css); views = module.createViews(viewsHost); views.navigated(); if(session) void views.resume(); render();},error => {console.warn('Huddle could not load flows, triage and journey.',error);});} // starts at mount: the journey trail records before the panel opens
  function render() {
    if (destroyed || presentation.hold(render)) return; if(!mentions&&!mentionsLoad&&session&&capability('mentions')&&capability('directory')&&adapter.directory)mentionsLoad=loadMentions().then(module=>{mentions=module;},notify); // preload before the first composer
    if(!floating()&&highlight.classList.contains('composing')){highlight.classList.remove('composing');highlight.hidden=true;}
    host.toggleAttribute('data-huddle-open',opened || pinning);
    host.toggleAttribute('data-huddle-collapsed',opened && collapsed && !pinning);
    const focused = shadow.activeElement as HTMLElement | null, focusId = focused?.id || (document.activeElement === document.body || document.activeElement === host ? pendingFocus : undefined);
    const textControl = focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement && ['text','search','url','tel'].includes(focused.type), selection = textControl ? {start:focused.selectionStart,end:focused.selectionEnd} : undefined;
    const scroll = shadow.querySelector('.content')?.scrollTop || 0;uiLife.abort();uiLife=new AbortController();uiSignal=AbortSignal.any([life.signal,uiLife.signal]);composerCleanup?.();composerCleanup=undefined;presentation.begin(ui,motion);motion=false;ui.replaceChildren();
    if (pinning) {clearPins(); renderShields(); const note = el('div',undefined,'pick-note'), message = el('span',notice || (pickStep ? 'Click the element for this flow step. Escape to cancel.' : reattach ? 'Click the new target. Escape to cancel.' : 'Click an element to comment. Escape to cancel.')), cancel = button('Cancel',cancelPin); cancel.disabled = false; message.setAttribute('role','status'); note.append(message,cancel); ui.append(note); return;}
    if(!opened && settings.launcher==='hidden') {clearPins();return;}
    if (!opened || collapsed) {
      const dock=el('aside',undefined,'review-dock');dock.setAttribute('aria-label','Collapsed Huddle feedback');
      const handle=grip('Move feedback toolbar'),count=threads.filter(t=>t.status!=='resolved').length;
      const expand=action('Expand feedback','bubble',()=>controller.open());expand.disabled=false;if(count){expand.setAttribute('aria-description',`${count} open`);expand.title=`Expand feedback (${count} open)`;}expand.classList.add('chat');expand.setAttribute('aria-expanded','false');expand.setAttribute('aria-controls','huddle-panel');
      if(count){const badge=el('span',count>99?'99+':String(count),'count');badge.setAttribute('aria-hidden','true');expand.append(badge);}dock.append(handle,addPin(),expand);if(opened&&(error||stale)){const status=el('span',error?'Feedback unavailable':'Updates paused','sr-only');status.setAttribute('role','status');dock.append(status);}
      ui.append(dock);presentation.attach(dock,handle);presentation.finish(ui);if(opened)scheduleResolution();else clearPins();return;
    }
    const panel = el('aside',undefined,'panel'); panel.id = 'huddle-panel'; panel.setAttribute('aria-label','Huddle feedback');
    const header = el('header'), heading = el('div',undefined,'row between'), brand = el('div',undefined,'brand'), tools = el('div',undefined,'row tools'); const movePanel=grip('Move feedback panel');brand.append(movePanel);if(session&&!needsOnboarding()&&!editingName)brand.append(addPin());
    const info = action('Review details','info',() => {scopeExpanded = !scopeExpanded; render();}); info.setAttribute('aria-expanded',String(scopeExpanded)); info.setAttribute('aria-controls','huddle-scope');
    const nameScreen=needsOnboarding()||editingName;
    if(session&&!nameScreen) tools.append(action('Transfer feedback','transfer',openTransfers));
    const collapse = action('Collapse feedback','collapse',() => controller.collapse()); collapse.disabled = false; collapse.setAttribute('aria-expanded','true'); collapse.setAttribute('aria-controls','huddle-panel'); tools.append(collapse); heading.append(brand,tools); header.append(heading);
    const content = el('div',undefined,'content');
    if(nameScreen){
      panel.classList.add('onboarding');content.setAttribute('aria-busy',String(busy||connecting));renderReviewerName(content,needsOnboarding());panel.append(header,content);ui.append(panel);presentation.attach(panel,movePanel,'panel');presentation.finish(ui);
      if(focusId){const target=shadow.getElementById(focusId);if(target instanceof HTMLElement){target.focus({preventScroll:true});if(selection&&target instanceof HTMLInputElement&&selection.start!==null&&selection.end!==null)target.setSelectionRange(selection.start,selection.end);}}
      if(session&&needsOnboarding()&&!nameFieldSeen){const field=shadow.getElementById('huddle-display-name');if(field instanceof HTMLInputElement&&!field.disabled){field.focus({preventScroll:true});nameFieldSeen=true;}}return;
    }
    if(scopeExpanded) {const details = el('div',undefined,'scope-details'); details.id = 'huddle-scope'; details.append(el('h3','Review details'));if(session)details.append(el('p','Reviewing as '+session.actor.name));details.append(el('p',`Workspace: ${currentContext.workspace}`),el('p',`Environment: ${currentContext.environment}`)); if(settings.reviewMode==='local')details.append(el('p','Saved only in this browser and origin. Export JSON to keep a portable backup.')); if(currentContext.release) details.append(el('p',`Release: ${currentContext.release}`));renderCapturedContext(details);content.append(details);}
    content.setAttribute('aria-busy',String(busy || loading || detailLoading || connecting));
    if(stale) content.append(note('Feedback may be out of date. Reconnecting automatically…','warn'));
    const gate = session ? content : el('div',undefined,'gate'); if(!session) content.append(gate); // signed-out states sit centred in the panel
    if (error && !(session && floating())) gate.append(note(error,'error'));
    if (notice) gate.append(note(notice,'done'));
    if (!session) {if(connecting || error) gate.append(el('p',connecting ? 'Checking review access…' : 'Feedback unavailable','muted')); else gate.append(note('Use your application’s existing sign-in to access team feedback.','info'),button('Check access again',() => {void initialize();}));}
    else {if(transfers?.active()) transfers.render(content,currentContext.page); else if (!selected && (!anchor || floating())) renderList(content); else renderThread(content);}
    const footer = el('footer',undefined,'panel-footer'); const reviewer=session&&settings.onDisplayNameChange?button(session.actor.name,()=>{editingName=true;scopeExpanded=false;nameValue='';error='';hidePreview();render();shadow.getElementById('huddle-display-name')?.focus();},'quiet'):el('span',session?.actor.name||'Feedback','muted');if(reviewer instanceof HTMLButtonElement){reviewer.setAttribute('aria-label','Edit reviewer name');reviewer.title='Change your display name';}if(settings.reviewMode==='local'){const mode=el('span','Local','badge');mode.title='Feedback stays in this browser. Export or copy it to share.';const identity=el('div',undefined,'row');identity.append(reviewer,mode);footer.append(identity,info);}else footer.append(reviewer,info);
    panel.append(header,content,footer); ui.append(panel); content.scrollTop = scroll;presentation.attach(panel,movePanel,'panel');presentation.finish(ui);if(session&&floating()&&!transfers?.active())renderCard();
    pendingFocus = undefined;
    if (focusId) {const target = shadow.getElementById(focusId); if(target && 'disabled' in target && target.disabled) pendingFocus = focusId; else {const next = target || shadow.querySelector<HTMLElement>('.content button:not([disabled])'); next?.focus({preventScroll: true}); if(selection && (next instanceof HTMLTextAreaElement || next instanceof HTMLInputElement) && selection.start !== null && selection.end !== null) next.setSelectionRange(selection.start,selection.end);}}
    scheduleResolution();
  }
  function pageComment() {try {draftContext = capturedContext(); anchor = capturedAnchor(pageAnchor()); selected = undefined; body = ''; mentionIds = []; shots.clear(); error = ''; render(); shadow.getElementById('huddle-body')?.focus();} catch (value) {setError(value);}}
  function directoryControls(parent:HTMLElement) {
    if(!capability('directory') || !adapter.directory) return;
    const label = el('label'), search = el('input'); label.append(el('span','Search approved members')); search.id = 'huddle-member-search'; label.htmlFor = search.id; search.type = 'search'; search.value = memberSearch; search.addEventListener('input',() => {memberSearch = search.value;}); search.addEventListener('keydown',event => {if(event.key === 'Enter') {event.preventDefault(); appliedMemberSearch = memberSearch; memberCursor = undefined; void loadDirectory();}}); label.append(search); parent.append(label); // Enter searches the host directory
    if(memberCursor) parent.append(button('First members',() => {memberCursor = undefined; void loadDirectory();})); if(memberNext) parent.append(button('Next members',() => {memberCursor = memberNext!; void loadDirectory();}));
  }
  async function loadDirectory() {
    if(!session || !capability('directory') || !adapter.directory) return; const stamp = epoch, sequence = ++memberSequence; memberLoading = true; render();
    try {const result = await call(signal => adapter.directory!(scope(),{search:appliedMemberSearch || undefined,cursor:memberCursor},signal)); if(stamp !== epoch || sequence !== memberSequence) return; if(!Array.isArray(result.items) || result.items.length > 100 || result.items.some(item => !item?.id || typeof item.name !== 'string') || result.nextCursor !== null && typeof result.nextCursor !== 'string') throw new CollaborationError('unavailable','The host member directory returned an invalid page.'); members = result.items; memberNext = result.nextCursor; memberLoaded = true;}
    catch(value) {if(stamp === epoch && sequence === memberSequence) setError(value);}
    finally {if(stamp === epoch && sequence === memberSequence) {memberLoading = false; render();}}
  }
  function replies(count:number) {const n = Math.max(0,count - 1); return n ? `${n} ${n === 1 ? 'reply' : 'replies'}` : 'No replies yet';}
  function filterMenu() {
    const wrap = el('div',undefined,'filter'), on = +allPages + +resolved, toggle = action(on ? `Filter threads (${on} on)` : 'Filter threads','filter',() => {filtersOpen = !filtersOpen; render();}); toggle.id = 'huddle-filter'; toggle.title = 'Filter'; toggle.setAttribute('aria-expanded',String(filtersOpen)); toggle.setAttribute('aria-controls','huddle-filter-menu'); if(on) {const badge = el('span',String(on),'count'); badge.setAttribute('aria-hidden','true'); toggle.append(badge);} wrap.append(toggle);
    if(filtersOpen) {const menu = el('div',undefined,'filter-menu'); menu.id = 'huddle-filter-menu'; menu.setAttribute('role','group'); menu.setAttribute('aria-label','Filters'); for (const [id,label,value,change] of [['huddle-filter-pages','All pages',allPages,() => {allPages = !allPages;}],['huddle-filter-resolved','Show resolved',resolved,() => {resolved = !resolved;}]] as const) {const labelNode = el('label'), check = el('input'); check.type = 'checkbox'; check.id = id; check.checked = value; check.addEventListener('change',() => {change(); listCursor = undefined; void refresh().catch(() => {});}); labelNode.append(check,document.createTextNode(label)); menu.append(labelNode);} menu.addEventListener('keydown',event => {if(event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); filtersOpen = false; render(); shadow.getElementById('huddle-filter')?.focus();}}); wrap.append(menu);}
    return wrap;
  }
  function targetBadge(state:Exclude<ResolvedAnchor['state'],'ok'>){const badge=el('span',undefined,'badge target-state');badge.setAttribute('role','img');badge.setAttribute('aria-label',anchorWarnings[state]);badge.title=anchorWarnings[state];badge.append(icon(state==='hidden'?'hidden':'warning'));return badge;}
  function threadCard(thread: Thread,hit?: {snippet: string; query: string; id: string}) {
    const card = button('',() => {void chooseThread(thread.id,hit && thread);},hit ? 'thread search-hit' : 'thread'), title = el('div',undefined,'row title'); card.id = hit ? hit.id : 'huddle-thread-'+encodeURIComponent(thread.id); title.append(avatar(thread.latestComment?.author||thread.createdBy),el('strong',thread.anchor.label));
    if (!hit && unread(thread)) title.append(el('span','New','badge new'));
    const found = resolutions.get(thread.id); if (!hit && found && found.state !== 'ok') title.append(targetBadge(found.state));
    const text = markMentions(el('p',hit ? hit.snippet : excerpt(latestText(thread) || (thread.flowId ? 'Flow discussion. No comments yet.' : ''),180),'thread-excerpt'),thread.latestComment?.mentions.map(item => item.name) || []);
    if (hit) markMatches(text,hit.query); title.append(statusDot(thread.status));
    card.append(title,text,el('small',hit ? thread.page : `${thread.latestComment ? thread.latestComment.author.name+' · ' : ''}${thread.commentCount} ${thread.commentCount === 1 ? 'comment' : 'comments'}${thread.page !== currentContext.page ? ' · '+thread.page : ''}`)); return card;
  }
  function markMatches(root: HTMLElement,query: string) { // marks each search word in the snippet
    const words = query.trim().split(/\s+/).filter(word => word.length > 1).map(word => word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')); if (!words.length) return;
    const pattern = new RegExp(words.join('|'),'gi'), walk = document.createTreeWalker(root,NodeFilter.SHOW_TEXT), texts: Text[] = []; while (walk.nextNode()) texts.push(walk.currentNode as Text);
    for (const node of texts) {const parts: Node[] = []; let last = 0; for (const match of node.data.matchAll(pattern)) {parts.push(document.createTextNode(node.data.slice(last,match.index)),el('mark',match[0])); last = match.index + match[0].length;} if (parts.length) node.replaceWith(...parts,document.createTextNode(node.data.slice(last)));}
  }
  function renderList(content: HTMLElement) {
    const bar = el('div',undefined,'row toolbar'), page = action('Add page-wide comment','page',pageComment); content.append(bar); views?.tabs(bar); views?.banner(content);
    if(views?.render(content)) {bar.append(page); return;}
    const searching = commentUi.search(bar,content); bar.append(filterMenu(),page); if (searching) return;
    const listHeading = el('div',undefined,'row between list-heading'); listHeading.append(el('h3',allPages ? 'All pages' : 'This page'),el('small',`${threads.length}${nextCursor ? '+' : ''} ${threads.length === 1 ? 'thread' : 'threads'}`)); content.append(listHeading);
    for (const thread of threads) content.append(threadCard(thread));
    if (!threads.length) {const empty = el('div',undefined,'empty-state'); empty.append(el('h3',loading ? 'Loading feedback…' : 'No comments yet'),el('p','Pin a comment to an element, or leave a note about this page.','muted')); content.append(empty);}
    if (listCursor) content.append(button('First threads',() => {listCursor = undefined; void refresh().catch(() => {});}));
    if (nextCursor !== null) content.append(button('Next threads',() => {listCursor = nextCursor!; void refresh().catch(() => {});}));
  }
  function renderCapturedContext(parent:HTMLElement) {
    if(!selected&&!anchor)return;
    const context=selected?.thread||draftContext;if(!context)return;
    const details=el('details'),summary=el('summary','Comment context');summary.id='huddle-captured-context';details.open=contextExpanded;details.addEventListener('toggle',()=>{if(details.isConnected)contextExpanded=details.open;},{signal:uiSignal});
    details.append(summary,el('p',`Page: ${context.page}`),link('Page URL',context.pageUrl));
    details.append(el('p',`Environment: ${selected?.thread.environment||settings.environment}${context.release?' · Release: '+context.release:''}`));
    const target=selected?.thread.anchor||anchor;if(target?.quote)details.append(el('blockquote',target.quote));
    if(context.viewContext!==undefined)details.append(el('pre',JSON.stringify(context.viewContext,null,2)));
    if(selected?.thread.provenance)details.append(el('p',`Source: ${selected.thread.provenance.datasetId} · ${selected.thread.provenance.recordId}`));parent.append(details);
  }
  function renderAssignment(parent:HTMLElement,thread:Thread) { // inline assignee field; opens a searchable member list
    const row=el('div',undefined,'row assignee'),label=el('span','Assignee','muted'),current=button('',()=>{assignmentExpanded=!assignmentExpanded;render();if(assignmentExpanded&&!memberLoaded)void loadDirectory();pendingFocus=assignmentExpanded?'huddle-member-search':'huddle-assignee';},'select');
    label.id='huddle-assignee-label';current.id='huddle-assignee';current.append(el('span',thread.assignee?.name||'Unassigned'));current.setAttribute('aria-label',`Assignee: ${thread.assignee?.name||'Unassigned'}`);current.setAttribute('aria-expanded',String(assignmentExpanded));current.setAttribute('aria-controls','huddle-assignment');current.disabled=busy;row.append(label,current);parent.append(row);
    if(!assignmentExpanded)return;
    const people=el('section',undefined,'assignment');people.id='huddle-assignment';people.setAttribute('aria-label','Assign comment');directoryControls(people);
    const pick=(id:string|null)=>{assignmentExpanded=false;pendingFocus='huddle-assignee';void patch({assigneeId:id});};
    const query=memberSearch.trim().toLowerCase();for(const member of members.filter(item=>!query||item.name.toLowerCase().includes(query))){const option=button('',()=>pick(member.id),'member');option.append(avatar(member),member.name);option.setAttribute('aria-pressed',String(thread.assignee?.id===member.id));option.disabled=busy;people.append(option);}
    if(memberLoading)people.append(el('p','Loading members…','muted'));const none=button('Unassigned',()=>pick(null),'member muted');none.setAttribute('aria-pressed',String(!thread.assignee));people.append(none);
    people.addEventListener('keydown',event=>{if(event.key==='Escape'){event.stopPropagation();assignmentExpanded=false;render();shadow.getElementById('huddle-assignee')?.focus();}},{signal:uiSignal});parent.append(people);
  }

  function renderThread(content: HTMLElement) {
    filtersOpen = false; // the filter menu belongs to the list; close it on leaving
    if(selected && historyExpanded) {renderHistory(content); return;}
    content.append(action('Back to comments','back',() => {persistDraft(); selected = undefined; anchor = undefined; body = ''; mentionIds = []; shots.clear(); render();},false,'quiet'));
    if(selected){
      const thread=selected.thread,box=el('div',undefined,'target'),head=el('div',undefined,'row thread-head'),actions=el('div',undefined,'row thread-actions'),label=thread.status==='resolved'?'Resolved':thread.status==='in_progress'?'In progress':'Open';
      head.append(statusDot(thread.status),el('h3',thread.anchor.label),el('small',label,'muted'));box.append(head);
      if(capability('assignment')&&capability('directory')&&adapter.directory)renderAssignment(box,thread);
      if(capability('triage')&&thread.status!=='resolved')actions.append(button(thread.status==='open'?'Start progress':'Stop progress',()=>{void patch({status:thread.status==='open'?'in_progress':'open'});}));
      actions.append(button(thread.status!=='resolved'?'Resolve thread':'Reopen thread',()=>{void patch({status:thread.status!=='resolved'?'resolved':'open'});},'primary'));box.append(actions);
      if(thread.page===currentContext.page){
        const found=resolveAnchor(thread.anchor);
        if(found.state==='ok'&&found.element&&!excluded(found.element))head.append(action('Find on page','locate',()=>{const target=resolveAnchor(thread.anchor).element;if(target&&!excluded(target))target.scrollIntoView({block:'center',behavior:'instant'});else{notice='Target is unavailable or excluded.';render();}}),action('Repin comment','pin',()=>startPin(true)));
        else{box.append(note(anchorWarnings[found.state==='ok'?'missing':found.state],'warn'));const fix=el('div',undefined,'row');fix.append(action('Repin comment','pin',()=>startPin(true),false),link('Open original page',thread.pageUrl));box.append(fix);}
      }else{const fix=el('div',undefined,'row');fix.append(link('Open original page',thread.pageUrl));box.append(fix);}
      views?.thread(box,thread);content.append(box);
    }
    for (const comment of selected?.comments.items || []) {const article = el('article','','comment');commentUi.comment(article,comment,selected!.thread.id); shots.thumbnails(article,comment); content.append(article);}
    if(selected){
      if(commentCursor)content.append(button('First replies',()=>{commentCursor=undefined;void loadDetail(selected!.thread.id).catch(()=>{});}));
      if(selected.comments.nextCursor!==null)content.append(button('Next replies',()=>{commentCursor=selected!.comments.nextCursor!;void loadDetail(selected!.thread.id).catch(()=>{});}));
    }
    composer(content);
    if(selected){const open=button('Thread history',()=>{historyExpanded=true;render();pendingFocus='huddle-history-back';},'quiet history-link');open.id='huddle-history';content.append(open);}
  }
  function story(record: HistoryRecord) { // plain-language history line
    const data=record.data as {before?: Partial<Thread>; after?: Partial<Thread>} | null,before=data?.before||{},after=data?.after||{};
    if(record.action!=='updated')return ({created:'Opened the thread',replied:'Replied','comment.edited':'Edited a comment','comment.deleted':'Deleted a comment'} as Record<string,string>)[record.action]||record.action;
    return before.status!==after.status?'Marked '+(after.status==='in_progress'?'in progress':after.status):before.assignee?.id!==after.assignee?.id?(after.assignee?'Assigned '+after.assignee.name:'Unassigned'):'Repinned the comment';
  }
  function renderHistory(content: HTMLElement) {
    const back=action('Back to thread','back',()=>{historyExpanded=false;render();pendingFocus='huddle-history';},false,'quiet');back.id='huddle-history-back';content.append(back,el('h3','Thread history','history-title'));
    for (const record of selected!.history.items) {const entry = el('details',undefined,'history-entry'), label = el('summary'), when = el('time',ago(record.createdAt)); when.dateTime = record.createdAt; when.title = new Date(record.createdAt).toLocaleString(); label.append(avatar(record.actor),el('span',`${story(record)}`),when); label.title = record.actor.name; label.id = 'huddle-history-'+encodeURIComponent(record.id); entry.open = historyEntry === record.id; entry.append(label); if(entry.open) entry.append(el('pre',JSON.stringify({actor:record.actor,data:record.data,provenance:record.provenance},null,2))); entry.addEventListener('toggle',() => {if(!entry.isConnected) return; if(entry.open && historyEntry !== record.id) {historyEntry = record.id; render();} else if(!entry.open && historyEntry === record.id) historyEntry = undefined;}); content.append(entry);}
    if (historyCursor) content.append(button('First history',() => {historyCursor = undefined; void loadDetail(selected!.thread.id).catch(() => {});}));
    if (selected!.history.nextCursor !== null) content.append(button('Next history',() => {historyCursor = selected!.history.nextCursor!; void loadDetail(selected!.thread.id).catch(() => {});}));
  }
  function composer(parent:HTMLElement,card=false) {
    const form = el('form',undefined,card ? 'card-form' : 'composer-box'), label = el('label',selected ? 'Reply' : 'Your comment','sr-only'); label.htmlFor = 'huddle-body'; const textarea = el('textarea'); textarea.id = 'huddle-body'; textarea.maxLength = 3000; textarea.required = true; textarea.value = body; textarea.placeholder = selected ? 'Reply…' : 'Add a comment…'; textarea.addEventListener('input',() => {body = textarea.value; persistDraft();},{signal:uiSignal}); textarea.addEventListener('paste',event => {if(attaching()) shots.paste(event);},{signal:uiSignal}); form.append(label,textarea); commentUi.composer(textarea,() => [...mentionNames.values()]);
    if(capability('mentions')&&capability('directory')&&adapter.directory){const wire=(late=false)=>{if(!late||textarea.isConnected)composerCleanup=mentions!.attachMentions({textarea,parent:form,selected:mentionIds.map(id=>({id,name:mentionNames.get(id)||members.find(member=>member.id===id)?.name||'Selected member'})),signal:AbortSignal.any([life.signal,contextLife.signal]),search:(query,signal)=>call(inner=>adapter.directory!(scope(),query,AbortSignal.any([inner,signal]))),change:selection=>{mentionIds=selection.map(member=>member.id);mentionNames.clear();for(const member of selection)mentionNames.set(member.id,member.name);persistDraft();},error:value=>{if(isCollaborationError(value)&&['forbidden','unauthenticated'].includes(value.code))setError(value);else notify(value);},avatar});};if(mentions)wire();else void loadMentions().then(module=>{mentions=module;wire(true);if(textarea.isConnected&&textarea.value.includes('@'))textarea.dispatchEvent(new Event('input'));},notify);} // suggestions load on first composer
    if(card && error) form.append(note(error,'error')); // the card keeps its own error beside the draft
    const tools = el('div',undefined,'row composer-tools'); if(!selected&&anchor)views?.composer(tools,form,anchor); if(attaching()) shots.composer(tools,form,busy);
    const submit = action(busy ? 'Saving…' : selected ? 'Post reply' : 'Post comment',busy ? 'reopen' : 'send',() => {},true,'primary send'); submit.id = 'huddle-submit-comment'; submit.type = 'submit'; submit.disabled = busy || shots.busy; tools.append(submit); form.append(tools); form.addEventListener('submit',event => {event.preventDefault(); void save();},{signal:uiSignal}); if(!card && !selected && anchor?.kind === 'page') parent.append(el('span','Whole page','tag')); parent.append(form);
  }
  const floating = () => !!anchor && !selected && anchor.kind !== 'page';
  let cardAnchor: Anchor | undefined;
  function renderCard() {
    const card = el('section',undefined,'composer-card'); card.id = 'huddle-composer'; card.setAttribute('aria-label','New comment'); if(cardAnchor !== anchor) {cardAnchor = anchor; card.classList.add('enter');}
    const close = action('Cancel comment','close',() => {persistDraft(); anchor = undefined; body = ''; mentionIds = []; shots.clear(); render();}); close.disabled = false; close.classList.add('dismiss'); card.append(close); composer(card,true);
    card.addEventListener('dragover',event => {if(attaching() && event.dataTransfer?.types.includes('Files')) event.preventDefault();},{signal:uiSignal}); card.addEventListener('drop',event => {if(attaching() && event.dataTransfer?.files.length) {event.preventDefault(); void shots.add(event.dataTransfer.files);}},{signal:uiSignal});
    ui.append(card); placeCard();
  }
  // the new-comment card sits beside its target, clear of the open panel; the target keeps a dashed outline while composing
  function placeCard() {
    const card = shadow.getElementById('huddle-composer'); if(!card || !floating()) return;
    const target = resolveAnchor(anchor!).element, box = ui.querySelector('.panel')?.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight, limit = (box?.width ? box.left : innerWidth) - 12;
    if(!target?.isConnected) {highlight.hidden = true; Object.assign(card.style,{left:Math.max(12,limit - w)+'px',top:'12px'}); return;}
    const r = viewportRect(target); let x = r.left + r.width + 12, y = r.top;
    if(x + w > limit) x = r.left - 12 - w; if(x < 12) {x = Math.min(Math.max(12,r.left),limit - w); y = r.top + r.height + 12;}
    Object.assign(card.style,{left:Math.max(12,x)+'px',top:Math.min(Math.max(12,y),innerHeight - h - 12)+'px'});
    highlight.hidden = false; highlight.classList.add('composing'); Object.assign(highlight.style,{left:`${r.left}px`,top:`${r.top}px`,width:`${r.width}px`,height:`${r.height}px`});
  }
  function grip(label: string) {const node = action(label,'close',() => {}); node.disabled = false; node.classList.add('drag-handle','grip'); const dots = el('span',undefined,'dots'); for(let i = 0; i < 6; i++) dots.append(el('i')); node.replaceChildren(el('span','Huddle','word'),dots); return node;}
  function addPin() {const node = action('Add pinned comment','plus',() => {if(!opened || collapsed) controller.open(); if(needsOnboarding()) pinAfterName = true; else startPin(false);},true,'add'); node.disabled = !session; return node;} // first visit: + asks for a name, then picks
  function statusDot(status: Thread['status']) {const text = status === 'resolved' ? 'Resolved' : status === 'in_progress' ? 'In progress' : 'Open', dot = el('span',undefined,'status-dot'); dot.dataset.status = status; dot.setAttribute('role','img'); dot.setAttribute('aria-label',text); dot.title = text; return dot;}
  // generated face per person (no network); hosts may supply real images with avatarUrl
  function avatar(person: Identity) {
    const url = settings.avatarUrl?.({id:person.id,name:person.name}); if(url) {const image = el('img',undefined,'avatar'); image.src = url; image.alt = ''; image.referrerPolicy = 'no-referrer'; return image;}
    let hash = 2166136261; for(const char of person.id || person.name) hash = Math.imul(hash ^ char.charCodeAt(0),16777619) >>> 0;
    const pick = (list: string[],shift: number) => list[(hash >>> shift) % list.length], ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns,'svg');
    const part = (tag: string,attrs: Record<string,string | number>) => {const node = document.createElementNS(ns,tag); for(const key in attrs) node.setAttribute(key,String(attrs[key])); svg.append(node);};
    svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('class','avatar'); svg.setAttribute('aria-hidden','true');
    part('circle',{cx:12,cy:12,r:12,fill:pick(['#d7ebe2','#dde6f5','#efe3d3','#ead9e6','#e4e8d2','#d9e8ee'],0)}); part('path',{d:'M3 24c1-5 4.5-7.5 9-7.5s8 2.5 9 7.5z',fill:pick(['#175f4c','#2f5ea8','#8d4b2a','#6b4aa0','#3f5250'],4)});
    part('circle',{cx:12,cy:10,r:5,fill:pick(['#f2d0b5','#d9a77f','#a86f4c','#6f4a33','#f5dcc8'],8)}); part('path',{d:pick(['M7 9.5C7 5.5 17 5.5 17 9.5 15 7.5 9 7.5 7 9.5z','M6.6 11C6 4.8 18 4.8 17.4 11 16 7.6 8 7.6 6.6 11z','M7.2 8.4C8.5 5.2 15.5 5.2 16.8 8.4z'],12),fill:pick(['#2b1d14','#5a3a22','#c48a3a','#7a7a7a','#1c2433'],16)});
    return svg;
  }
  function renderReviewerName(content:HTMLElement,joining:boolean){
    if(!joining)content.append(action('Back to feedback','back',()=>{editingName=false;nameValue='';error='';render();},false,'quiet'));
    if(error)content.append(note(error,'error'));
    if(!session){const status=el('p',connecting?'Getting your reviewer name…':'Review access is unavailable.','muted');status.setAttribute('role','status');content.append(status);if(!connecting)content.append(button('Check access again',()=>{void initialize();}));return;}
    content.append(el('h3',joining?'Welcome to Huddle':'Your name'),...(joining?[]:[el('p','Update how your name appears on new comments.','onboarding-copy')]));
    if(joining&&settings.reviewMode==='local')content.append(el('p','Feedback stays in this browser. Export or copy it to share.','onboarding-copy'));
    const form=el('form'),label=el('label','Your name (optional)'),field=el('input');field.id='huddle-display-name';field.placeholder=session.actor.name;field.value=nameValue;field.maxLength=80;field.setAttribute('autocomplete','nickname');field.disabled=busy||connecting;field.addEventListener('input',()=>{nameValue=field.value;},{signal:uiSignal});label.htmlFor=field.id;label.append(field);
    const submit=el('button',busy?'Saving…':joining?'Continue':'Update name','primary');submit.type='submit';submit.disabled=busy||connecting;form.append(label,submit);form.addEventListener('submit',event=>{event.preventDefault();void changeDisplayName(nameValue,joining);},{signal:uiSignal});content.append(form);
  }
  async function changeDisplayName(value:string,joining:boolean){
    if(!settings.onDisplayNameChange||!session||busy||connecting)return;const stamp=epoch,actor=session.actor.id;busy=true;error='';render();
    try{
      if(!await resolveSession()||stamp!==epoch||session?.actor.id!==actor)return;
      if(!joining||value.trim()){await call(signal=>settings.onDisplayNameChange!(value.trim(),signal));if(stamp!==epoch||!await resolveSession()||session?.actor.id!==actor)return;}
      if(joining){onboardingStore?.write('complete',true);onboarded=true;nameFieldSeen=false;}
      editingName=false;scopeExpanded=false;nameValue='';busy=false;await initialize();if(joining&&pinAfterName&&stamp===epoch&&session&&!body)startPin(false);else shadow.getElementById('huddle-action-add-pinned-comment')?.focus();pinAfterName=false;
    }catch(value){if(stamp===epoch)setError(value);}finally{if(stamp===epoch){busy=false;render();}}
  }
  async function resolveSession(): Promise<boolean> {
    const stamp = epoch, result = await call(signal => adapter.session(scope(),signal));
    if (stamp !== epoch || destroyed) return false;
    if (result.scope.workspace !== settings.workspace || result.scope.environment !== settings.environment || !result.actor?.id || !result.actor.name) throw new CollaborationError('forbidden','The host did not authorize this review scope.');
    if (session && session.actor.id !== result.actor.id) {persistDraft(); invalidate(); clearPrivate(); cursor = undefined; listCursor = undefined; session = result; setupStorage(); queueMicrotask(() => {if (active()) void initialize();}); return false;}
    const first = !session; session = result; if (first) setupStorage();
    return true;
  }
  async function initialize() {
    if (!active() || connecting) return; if (polling) {updateQueued = true; return;} stopUpdates(); connecting = true; error = ''; const stamp = epoch; render();
    try {
      if (!await resolveSession() || stamp !== epoch || needsOnboarding()) return;
      const baseline = await call(signal => adapter.changes(scope(),undefined,signal)); if (stamp !== epoch) return; cursor = baseline.cursor;
      await refresh();
      if (restoredTarget && stamp === epoch) {const id = restoredTarget; restoredTarget = ''; try {const result = await call(signal => adapter.detail(scope(),id,{},signal)); if (stamp === epoch) selected = result;} catch (value) {if (stamp === epoch && isCollaborationError(value) && value.code === 'not_found') {anchor = capturedAnchor(pageAnchor()); notice = 'The original thread is unavailable. Your draft is kept as a page comment.';} else throw value;}}
      if (stamp === epoch) {pollAttempt = 0; startUpdates(); void views?.resume();}
    } catch (value) {if (stamp === epoch) {setError(value); if (stamp === epoch && (!(isCollaborationError(value)) || ['network','timeout','rate_limited','unavailable'].includes(value.code))) schedulePoll(backoff(value));}}
    finally {if (stamp === epoch) {connecting = false; render();}}
  }
  async function refresh() {
    if (!session || !active() || needsOnboarding()) return;
    const seq = ++loadSequence, stamp = epoch; loading = true; render();
    try {
      // with triage, open and in_progress are both active: list all and hide resolved locally
      const triage = capability('triage'), result = await call(signal => adapter.list(scope(),{page: allPages ? undefined : currentContext.page,status: resolved || triage ? undefined : 'open',cursor: listCursor,limit: 50},signal));
      if (stamp !== epoch || seq !== loadSequence) return;
      threads = result.items.slice(0,100).filter(item => resolved || item.status !== 'resolved'); nextCursor = result.nextCursor; error = ''; stale = false;
      if (store?.read('baseline') === null) {for (const thread of threads) markRead(thread); store.write('baseline',true);}
    } catch (value) {if (stamp === epoch && seq === loadSequence) {stale = true; setError(value); throw value;}}
    finally {if (stamp === epoch && seq === loadSequence) {loading = false; render();}}
  }
  async function loadDetail(id: string) {
    const seq = ++detailSequence, stamp = epoch; detailLoading = true; render();
    try {const result = await call(signal => adapter.detail(scope(),id,{commentsCursor: commentCursor,historyCursor,limit: 50},signal)); if (stamp !== epoch || seq !== detailSequence || selected?.thread.id !== id) return; selected = result; markRead(result.thread);}
    catch (value) {if (stamp === epoch && seq === detailSequence) {stale = true; setError(value); throw value;}}
    finally {if(stamp === epoch && seq === detailSequence) {detailLoading = false; render();}}
  }
  async function chooseThread(id: string,found?: Thread) {
    persistDraft(); const thread = found || threads.find(item => item.id === id); if (!thread) return;
    body = ''; mentionIds = []; shots.clear(); anchor = undefined; commentCursor = historyCursor = undefined; assignmentExpanded = historyExpanded = contextExpanded = false; historyEntry = undefined;
    selected = {thread,comments: {items: [],nextCursor: null},history: {items: [],nextCursor: null}}; error = '';
    const draft = store?.read<Draft>(draftKey); if (draft?.threadId === id) {body = draft.body; mentionIds = draft.mentions;}
    collapsed = false; hidePreview(); render(); shadow.getElementById('huddle-action-back-to-comments')?.focus(); try {await loadDetail(id);} catch { /* detail error is rendered */ }
  }
  function capturedContext(): Omit<Context,'workspace' | 'environment'> {
    const {workspace: _workspace,environment: _environment,...context} = currentContext;
    const result = {...context,page: redact(context.page,'page'),pageUrl: redact(context.pageUrl,'pageUrl'),release: context.release === undefined ? undefined : redact(context.release,'release')};
    if (settings.viewContext) {
      let budget = 1000;
      const clean = (value: unknown,depth: number): unknown => {
        if (depth > 16 || --budget < 0) throw new Error('View context is too complex.');
        if (typeof value === 'string') return redact(value,'viewContext');
        if (typeof value === 'number') {if (!Number.isFinite(value)) throw new Error('View context numbers must be finite.'); return value;}
        if (value === null || typeof value === 'boolean') return value;
        if (Array.isArray(value)) return value.map(item => clean(item,depth + 1));
        if (value && typeof value === 'object' && [Object.prototype,null].includes(Object.getPrototypeOf(value))) {
          const entries = Object.entries(value).map(([key,item]) => [redact(key,'viewContextKey'),clean(item,depth + 1)] as const);
          if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error('Redacted context keys collide.');
          return Object.fromEntries(entries);
        }
        throw new Error('View context must contain only JSON values.');
      };
      const viewContext = clean(settings.viewContext(),0) as Context['viewContext'];
      if (new TextEncoder().encode(JSON.stringify(viewContext)).byteLength > 8192) throw new Error('View context must be bounded JSON (at most 8 KiB).');
      return {...result,viewContext};
    }
    return result;
  }
  async function save() {
    if (busy || !session || needsOnboarding() || !body.trim() || (!anchor && !selected)) return;
    busy = true; error = ''; const stamp = epoch, sent = body, sentMentions = capability('mentions') ? [...mentionIds] : [],sentColor=undefined, format = commentUi.format(), target = anchor, id = selected?.thread.id, savedKey = draftKey, savedStore = store;
    render();
    try {
      if (!await resolveSession() || stamp !== epoch) return;
      const context = target ? (draftContext ||= capturedContext()) : undefined;
      persistDraft();
      const extras = target ? views?.extras(target) ?? {} : {}, attachmentIds = attaching() && shots.pending ? await shots.upload() : undefined; if (stamp !== epoch) return;
      const payload = target ? {...context,anchor: target,body: sent,color:sentColor,format,mentions: sentMentions,attachmentIds,...extras} : {body: sent,color:sentColor,format,mentions: sentMentions,attachmentIds};
      const idempotencyKey = requests.idFor({scope: scope(),actor: session!.actor.id,path: target ? 'new' : id,payload});
      const result = target ? await call(signal => adapter.create(scope(),{...context!,anchor: target,body: sent,color:sentColor,format,mentions: sentMentions,attachmentIds,...extras,idempotencyKey},signal)) : await call(signal => adapter.reply(scope(),id!,{body: sent,color:sentColor,format,mentions: sentMentions,attachmentIds,idempotencyKey},signal));
      if (stamp !== epoch) return; requests.clear(); if (attachmentIds) shots.clear(); if(target) views?.saved();
      const saved = savedStore?.read<Draft>(savedKey); if (saved?.body === sent && JSON.stringify(saved.mentions) === JSON.stringify(sentMentions)) savedStore?.remove(savedKey,saved);
      if (draftKey === savedKey && anchor === target && selected?.thread.id === id) {body = remainderAfterSave(body,sent); selected = result; anchor = undefined; if (body.trim()) persistDraft(); else mentionIds = []; markRead(result.thread);}
      notice = 'Comment saved.'; noticeUntil = Date.now() + 4000; await refresh();
    } catch (value) {if (stamp === epoch) {persistDraft(); setError(value);}}
    finally {if (stamp === epoch) {busy = false; render();}}
  }
  async function patch(change: Omit<Update,'expectedVersion' | 'idempotencyKey'>) {
    if (!selected || busy || !session) return; busy = true; const stamp = epoch, id = selected.thread.id; error = ''; render();
    const payload = {...change,expectedVersion: selected.thread.version};
    try {
      if (!await resolveSession() || stamp !== epoch) return;
      const idempotencyKey = updates.idFor({scope: scope(),actor: session!.actor.id,id,payload});
      const result = await call(signal => adapter.update(scope(),id,{...payload,idempotencyKey},signal)); if (stamp !== epoch) return; updates.clear(); if (selected?.thread.id === id) selected = result; await refresh();
    } catch (value) {if (stamp === epoch) {setError(value); if (isCollaborationError(value) && value.code === 'conflict' && selected) {try {await loadDetail(id);} catch { /* keep the conflict visible */ } notice = 'The thread changed. Review the current version before trying again.';}}}
    finally {if (stamp === epoch) {busy = false; render();}}
  }
  function backoff(value: unknown) {const server = isCollaborationError(value) ? value.retryAfterMs || 0 : 0; return Math.min(120000,Math.max(server,Math.min(30000,1000 * 2 ** Math.min(pollAttempt++,5)) * (.75 + Math.random() * .25)));}
  function schedulePoll(delay = 10000) {clearTimeout(pollTimer); pollTimer = undefined; if (active()) pollTimer = setTimeout(() => {pollTimer = undefined; if (session) void poll(); else void initialize();},delay);}
  async function poll() {
    if (!active() || !session) return; if (connecting) {schedulePoll(); return;} if (polling) {updateQueued = true; return;} polling = true; const stamp = epoch; let delay = 10000;
    try {
      if (!await resolveSession() || stamp !== epoch) return;
      const result = await call(signal => adapter.changes(scope(),cursor,signal)); if (stamp !== epoch) return;
      if (result.reset) {listCursor = commentCursor = historyCursor = undefined; threads = []; resolutions.clear();}
      if (result.items.length || result.reset || stale) {await refresh(); if (selected) await loadDetail(selected.thread.id); await views?.refresh();}
      if (stamp !== epoch) return; cursor = result.cursor; if (Date.now() >= noticeUntil) notice = ''; error = ''; // the save's own change event polls at once and must not wipe its confirmation
      pollAttempt = 0; if (result.hasMore) delay = 0;
    } catch (value) {if (stamp === epoch) {setError(value); delay = backoff(value);}}
    finally {if (stamp === epoch) {polling = false; render(); const queued = updateQueued; updateQueued = false; schedulePoll(queued ? 0 : delay);}}
  }
  function startUpdates() {
    stopUpdates(); schedulePoll();
    if (!adapter.subscribe || !active() || !session) return;
    const subscription = new AbortController(); subscriptionLife = subscription; const stamp = epoch;
    try {const cleanup = adapter.subscribe(scope(),() => {if (stamp === epoch) schedulePoll(60);},value => {if (stamp !== epoch) return; setError(value); if (stamp === epoch && session) {stopUpdates(); schedulePoll();}},AbortSignal.any([life.signal,contextLife.signal,subscription.signal])); if (stamp !== epoch || subscription.signal.aborted) cleanup(); else unsubscribe = cleanup;}
    catch (value) {setError(value); if (session) schedulePoll();}
  }
  function cancelPin() {pinning = false; reattach = false; pickStep = undefined; pressed = undefined; pinLife?.abort(); pinLife = undefined; shields.replaceChildren(); highlight.hidden = true; opened = true; render();}
  function startPin(isReattach: boolean) {
    persistDraft(); pinning = true; reattach = isReattach; error = notice = ''; pinLife?.abort(); pinLife = new AbortController(); const signal = AbortSignal.any([life.signal,pinLife.signal]);
    for(const win of sameOriginFrames(document)) {win.addEventListener('pointermove',pointer,{signal,passive:true}); win.addEventListener('pointerdown',down,{signal,capture:true}); win.addEventListener('click',click,{signal,capture:true}); win.addEventListener('keydown',keydown,{signal});} // same-origin frames receive their own events
    render();
  }
  // Cross-origin frames never deliver events to this page: cover them while picking so a click becomes a region pin on the frame element.
  function renderShields() {
    shields.replaceChildren(); const frames = [document,...sameOriginFrames(document).map(win => win.document)].flatMap(doc => [...doc.querySelectorAll('iframe,frame')]).filter(frame => opaque(frame) && !excluded(frame));
    for(const frame of frames.slice(0,50)) {
      const box = viewportRect(frame), shield = el('div',undefined,'frame-shield'); if(!box.width || !box.height) continue; Object.assign(shield.style,{left:`${Math.max(box.left,box.clip.left)}px`,top:`${Math.max(box.top,box.clip.top)}px`,width:`${Math.min(box.left+box.width,box.clip.right)-Math.max(box.left,box.clip.left)}px`,height:`${Math.min(box.top+box.height,box.clip.bottom)-Math.max(box.top,box.clip.top)}px`});
      shield.title = 'Embedded content from another site: pin a region of this frame';
      shield.addEventListener('pointerdown',event => {pressed = {element:frame,x:event.clientX,y:event.clientY};}); shield.addEventListener('click',event => {event.preventDefault(); place(frame,event.clientX,event.clientY,'');}); shields.append(shield);
    }
  }
  function composed(element: Element): Element[] {const chain: Element[] = []; for(let node: Element | null = element; node && chain.length < 400; node = node.parentElement || (node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.ownerDocument.defaultView !== window ? node.ownerDocument.defaultView?.frameElement ?? null : null)) chain.push(node); return chain;}
  function excluded(element: Element): boolean {
    const chain = composed(element); if (chain.some(node => node.matches('[data-huddle-root],[data-feedback-ui],[data-huddle-exclude],input[type=password],textarea'))) return true;
    try {for (const node of chain) if (settings.excludeElement?.(node)) return true;} catch (value) {notify(value); return true;}
    return false;
  }
  function selectedQuote(element:Element): string {
    const selection = element.ownerDocument.defaultView?.getSelection(); if(!selection?.rangeCount) return ''; const range = selection.getRangeAt(0), common = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    if(!common || !element.contains(common) || excluded(common)) return '';
    const descendants = [...element.querySelectorAll('*')]; if(descendants.length > 1000 || [element,...descendants].some(node => (excluded(node) || node.matches('input,textarea,select')) && range.intersectsNode(node))) return '';
    return selection.toString();
  }
  function excludedText(element:Element): boolean {let count = 0; for(const child of element.querySelectorAll('*')) if(++count > 1000 || excluded(child)) return true; return false;}
  const targetOf = (event: Event) => event.composedPath().find(node => (node as Node).nodeType === 1) as Element | undefined; // frame events carry another realm's Element
  function pointer(event: PointerEvent) {
    if (!pinning || event.composedPath().includes(host)) return;
    const target = targetOf(event); if (!target) return;
    const element = pickTarget(target); if (excluded(element)) {highlight.hidden = true; return;}
    const rect = viewportRect(element); highlight.hidden = false; Object.assign(highlight.style,{left: `${rect.left}px`,top: `${rect.top}px`,width: `${rect.width}px`,height: `${rect.height}px`});
  }
  function click(event: MouseEvent) {
    if (!pinning || event.composedPath().includes(host)) return;
    const target = targetOf(event); if (!target) return;
    event.preventDefault(); event.stopImmediatePropagation(); const element = pickTarget(target), own = element.getBoundingClientRect(), box = viewportRect(element);
    place(element,event.clientX + box.left - own.left,event.clientY + box.top - own.top,selectedQuote(element));
  }
  function down(event: PointerEvent) {
    if (!pinning || event.composedPath().includes(host)) return; const target = targetOf(event); if (!target) return;
    const element = pickTarget(target), own = element.getBoundingClientRect(), box = viewportRect(element); pressed = {element,x:event.clientX + box.left - own.left,y:event.clientY + box.top - own.top};
  }
  // x/y are in this window's viewport. Opaque targets, drags and targets without a usable path become region pins (ADR 0003).
  function place(element: Element,x: number,y: number,quote: string) {
    const start = pressed?.element === element ? pressed : undefined; pressed = undefined;
    if (excluded(element) || excludedText(element)) {notice = 'This element contains excluded content or is too broad to capture. Choose a more specific target or use a page comment.'; render(); return;}
    try {
      const dragged = !!start && Math.hypot(x - start.x,y - start.y) > 6, path = pathOf(element); let built: Anchor | null = null, rect = viewportRect(element);
      if (path && !dragged && !opaque(element)) {built = {...buildAnchor(element,{quote,x: (x - rect.left) / Math.max(1,rect.width),y: (y - rect.top) / Math.max(1,rect.height)}),...path}; if (!built.selector) built = null;}
      if (!built) {
        const container = !path ? composed(element).find(node => node.getRootNode() === document) || document.body : buildAnchor(element,{x:0,y:0}).selector ? element : element.ownerDocument.body; rect = viewportRect(container); // no usable path: the containing top-level element
        const left = dragged ? Math.min(x,start!.x) : x, top = dragged ? Math.min(y,start!.y) : y, w = Math.max(1,rect.width), h = Math.max(1,rect.height);
        built = regionAnchor(container,{x:(left - rect.left) / w,y:(top - rect.top) / h,width:dragged ? Math.abs(x - start!.x) / w : 0,height:dragged ? Math.abs(y - start!.y) / h : 0});
        if (!built) throw new Error('This target cannot be pinned. Use a page comment.');
      }
      built = capturedAnchor(built);
      for(let parent = element.parentElement,index = 0; parent && index < 4 && !parent.matches('body,html'); parent = parent.parentElement,index++) {const heading = parent.querySelector('h1,h2,h3,h4,h5,h6'); if(heading && (excluded(heading) || excludedText(heading))) built.context = '';}
      const update = reattach, step = pickStep; notice = ''; cancelPin();
      if (step) step(built); else if (update) void patch({anchor: built}); else {draftContext = capturedContext(); selected = undefined; anchor = built; body = ''; mentionIds = []; shots.clear(); persistDraft(); render(); shadow.getElementById('huddle-body')?.focus();}
    } catch (value) {cancelPin(); setError(value);}
  }
  function hidePreview() {clearTimeout(previewTimer); previewTimer = undefined; previewId = undefined; previewHovered = false; preview.hidden = true; preview.replaceChildren(); for(const pin of pinNodes.values()) pin.removeAttribute('aria-describedby');}
  function clearPins() {hidePreview(); pinNodes.clear(); pins.replaceChildren();}
  function deferHidePreview() {clearTimeout(previewTimer); previewTimer = setTimeout(() => {if(!previewHovered && !pins.contains(shadow.activeElement)) hidePreview();},120);}
  function showPreview(id: string) {const focused=shadow.activeElement;if(focused instanceof HTMLElement&&focused.classList.contains('pin')&&focused.id!=='huddle-pin-'+encodeURIComponent(id))return;clearTimeout(previewTimer); previewId = id; renderPreview();}
  function renderPreview() {
    if(!previewId) return;
    const thread = threads.find(item => item.id === previewId), pin = pinNodes.get(previewId);
    if(!thread || !pin || !opened || pinning) {hidePreview(); return;}
    for(const node of pinNodes.values()) node.removeAttribute('aria-describedby');
    pin.setAttribute('aria-describedby',preview.id); preview.replaceChildren(el('strong',thread.anchor.label),el('p',excerpt(latestText(thread))),el('small',replies(thread.commentCount))); preview.hidden = false;
    preview.style.maxHeight = '';
    const rect = pin.getBoundingClientRect(), width = preview.offsetWidth; let height = preview.offsetHeight;
    const box = ui.querySelector('.panel')?.getBoundingClientRect(), clear = (x: number) => !box?.width || x + width <= box.left - 6 || x >= box.right + 6 || rect.top + height < box.top || rect.top > box.bottom; // never cover the open panel's controls
    const rightFits = rect.right + width + 10 <= innerWidth - 12 && clear(rect.right + 10), leftFits = rect.left - width - 10 >= 12 && clear(rect.left - width - 10);
    const left = rightFits ? rect.right + 10 : leftFits ? rect.left - width - 10 : (rect.left + rect.right - width) / 2;
    let top = rect.top;
    if(!rightFits && !leftFits) {
      const below = innerHeight - rect.bottom - 22, above = rect.top - 22, useBelow = below >= height || below >= above;
      preview.style.maxHeight = `${Math.max(24,useBelow ? below : above)}px`; height = preview.offsetHeight;
      top = useBelow ? rect.bottom + 10 : rect.top - height - 10;
    }
    preview.style.left = `${Math.max(12,Math.min(left,innerWidth - width - 12))}px`;
    preview.style.top = `${Math.max(12,Math.min(top,innerHeight - height - 12))}px`;
  }
  function geometry() {
    geometryFrame = 0; if (pinning) renderShields(); else placeCard(); // shields follow scrolling while picking
    if (needsOnboarding() || !opened || pinning || document.visibilityState === 'hidden') {clearPins(); return;}
    const visible = new Set<string>(), placed: {x:number;y:number}[] = [];
    for (const [i,t] of threads.entries()) {
      if (t.page !== currentContext.page || (t.status === 'resolved' && !resolved)) continue;
      const found = resolutions.get(t.id); if (!found?.element?.isConnected || excluded(found.element) || ['missing','hidden','ambiguous'].includes(found.state)) continue;
      const rect = found.element.getBoundingClientRect(); if (!rect.width || !rect.height) continue;
      const frameWindow = found.element.ownerDocument.defaultView; if (frameWindow && frameWindow !== window && !watched.has(frameWindow)) {watched.add(frameWindow); frameWindow.addEventListener('scroll',scheduleGeometry,{signal: life.signal,capture: true,passive: true});}
      const box = viewportRect(found.element), x = box.left + box.width * (t.anchor.x + (t.anchor.region?.width || 0) / 2), y = box.top + box.height * (t.anchor.y + (t.anchor.region?.height || 0) / 2);
      const above = t.anchor.kind === 'element' && box.height <= 64; // small targets: badge sits on top of them, so text stays readable and controls clickable
      if (y < Math.max(0,box.clip.top) || y > Math.min(innerHeight,box.clip.bottom) || x < Math.max(0,box.clip.left) || x > Math.min(innerWidth,box.clip.right)) continue;
      const position = placePin(above ? {x,y:box.top - 12} : {x,y},placed,{width:innerWidth,height:innerHeight}); placed.push(position);
      visible.add(t.id); let pin = pinNodes.get(t.id);
      if(!pin) {
        pin = button('',() => {void chooseThread(t.id);},'pin'); pin.id = 'huddle-pin-'+encodeURIComponent(t.id);
        pin.addEventListener('pointerenter',() => showPreview(t.id)); pin.addEventListener('pointerleave',deferHidePreview); pin.addEventListener('focus',() => showPreview(t.id)); pin.addEventListener('blur',deferHidePreview);
        pinNodes.set(t.id,pin); pins.append(pin);
      }
      pin.replaceChildren(icon('bubble'),el('span',String(i+1),'pin-number'));pin.disabled = busy; pin.classList.toggle('warning',found.state !== 'ok'); pin.classList.toggle('selected',selected?.thread.id === t.id); pin.setAttribute('aria-label',`Open feedback: ${t.anchor.label}`); pin.style.left = `${position.x}px`; pin.style.top = `${position.y}px`;
    }
    for(const [id,pin] of pinNodes) if(!visible.has(id)) {pin.remove(); pinNodes.delete(id);}
    renderPreview();
  }
  function scheduleGeometry() {if (!geometryFrame && !destroyed && (opened || pinning)) geometryFrame = requestAnimationFrame(geometry);}
  function scheduleResolution() {
    if (resolveFrame || destroyed || !opened || document.visibilityState === 'hidden') return;
    resolveFrame = requestAnimationFrame(() => {resolveFrame = 0; resolutions = new Map(threads.filter(t => t.page === currentContext.page).map(t => [t.id,resolveAnchor(t.anchor)])); scheduleGeometry();});
  }
  const observer = new MutationObserver(records => {
    if (records.every(r => r.target === host || r.target.getRootNode() === shadow)) return;
    // Re-resolve only after page mutations, never on a periodic DOM scan.
    routeChange(); scheduleResolution();
    const modal = [...document.querySelectorAll('dialog[open]')].find(el => el.matches(':modal'));
    const parent = modal || document.documentElement; if (host.parentElement !== parent) {parent.append(host); topLayer();}
    const top = document.querySelector('dialog[open],:popover-open'); if (top && top !== surface && opened) {try {surface.hidePopover(); topLayer();} catch { /* unsupported */ }}
  }); observer.observe(document.documentElement,{childList: true,subtree: true,attributes: true,attributeFilter: ['hidden','open','class','style','aria-expanded'],characterData: true});
  function routeChange() {
    if (destroyed) return;
    const next = getContext(); if (JSON.stringify(next) === JSON.stringify(currentContext)) return;
    const scopeChanged = next.workspace !== currentContext.workspace || next.environment !== currentContext.environment;
    persistDraft(); invalidate(); transfers?.reset(); clearPins(); currentContext = next; draftContext = undefined; selected = undefined; anchor = undefined; body = ''; mentionIds = []; shots.clear(); threads = []; resolutions.clear(); notice = ''; error = ''; cursor = undefined; listCursor = commentCursor = historyCursor = undefined; restoredTarget = '';
    if (scopeChanged) clearPrivate(); else setupStorage(); views?.navigated(); render(); if (active()) void initialize();
  }
  const onVisibility = () => {if (document.visibilityState === 'hidden') {persistDraft(); invalidate(); clearPins(); cancelAnimationFrame(geometryFrame); cancelAnimationFrame(resolveFrame); geometryFrame = resolveFrame = 0;} else {routeChange(); if (active()) void initialize(); scheduleResolution();}};
  const keydown = (event: KeyboardEvent) => {if (event.key === 'Escape') {if (!preview.hidden) {event.preventDefault(); hidePreview();} else if (pinning) {event.preventDefault(); cancelPin();} else if (opened && event.composedPath().includes(host)) {event.preventDefault(); controller.collapse();}}};
  const originalPush = history.pushState, originalReplace = history.replaceState;
  const push: History['pushState'] = function(this: History,...args) {originalPush.apply(this,args); routeChange();};
  const replace: History['replaceState'] = function(this: History,...args) {originalReplace.apply(this,args); routeChange();};
  history.pushState = push; history.replaceState = replace;
  window.addEventListener('pointermove',pointer,{signal: life.signal,passive: true}); window.addEventListener('click',click,{signal: life.signal,capture: true}); window.addEventListener('pointerdown',down,{signal: life.signal,capture: true});
  window.addEventListener('load',event => {if (event.target instanceof Element && /^i?frame$/i.test(event.target.tagName)) scheduleResolution();},{signal: life.signal,capture: true});
  for(const type of ['keydown','keypress','keyup'] as const) host.addEventListener(type,event => {if(event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation();},{signal:life.signal}); // typing a comment must not trigger the site's own shortcuts
  window.addEventListener('keydown',keydown,{signal: life.signal}); window.addEventListener('scroll',scheduleGeometry,{signal: life.signal,capture: true,passive: true});
  window.addEventListener('resize',scheduleResolution,{signal: life.signal}); window.addEventListener('popstate',routeChange,{signal: life.signal}); window.addEventListener('hashchange',routeChange,{signal: life.signal});
  document.addEventListener('visibilitychange',onVisibility,{signal: life.signal});
  window.addEventListener('online',() => {if (active()) void initialize();},{signal: life.signal});
  document.addEventListener('toggle',event => {if (event.composedPath().includes(host) || !(event.target instanceof HTMLElement) || !event.target.matches('[popover]')) return; try {surface.hidePopover(); topLayer();} catch { /* fixed-host fallback */ } scheduleResolution();},{capture: true,signal: life.signal});
  ui.addEventListener('keydown',event => {if((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {const field = shadow.getElementById('huddle-search'); if(field) {event.preventDefault(); field.focus();}}},{signal:life.signal}); // only while focus is inside Huddle: the browser's own find stays available on the page
  const controller: Huddle = {
    open() {if (destroyed) return;if(!opened||collapsed){let focused=document.activeElement;while(focused?.shadowRoot?.activeElement)focused=focused.shadowRoot.activeElement;if(focused instanceof HTMLElement&&focused.getRootNode()!==shadow&&!host.contains(focused)&&!focused.matches('body,html'))opener=focused;} if(opened) {if(collapsed) {collapsed = false;motion=true; render(); (needsOnboarding()?shadow.getElementById('huddle-display-name'):undefined)?.focus();if(!needsOnboarding()||!session)shadow.getElementById('huddle-action-collapse-feedback')?.focus();} return;} let focused = document.activeElement; while(focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement; opener = focused instanceof HTMLElement && focused.getRootNode() !== shadow && !host.contains(focused) ? focused : null; opened = true; collapsed = false;motion=true; topLayer(); render(); (needsOnboarding()?shadow.getElementById('huddle-display-name'):undefined)?.focus();if(!needsOnboarding()||!session)shadow.getElementById('huddle-action-collapse-feedback')?.focus(); void initialize();},
    collapse() {if(destroyed || !opened || pinning || collapsed) return; pinAfterName = false; persistDraft(); hidePreview(); collapsed = true;motion=true; render(); shadow.getElementById('huddle-action-expand-feedback')?.focus();},
    close() {if (destroyed) return; persistDraft(); invalidate(); clearPrivate(); cursor = undefined; listCursor = commentCursor = historyCursor = undefined; opened = false; collapsed = false; pinning = false; highlight.hidden = true; render(); if (opener?.isConnected) opener.focus(); else shadow.getElementById('huddle-action-expand-feedback')?.focus();},
    updateContext(context) {if (destroyed) return; validateOptions({...settings,...context}); Object.assign(settings,context); routeChange();},
    destroy() {if (destroyed) return; persistDraft(); destroyed = true; shots.destroy();uiLife.abort();composerCleanup?.(); invalidate(); life.abort(); observer.disconnect(); cancelAnimationFrame(geometryFrame); cancelAnimationFrame(resolveFrame); if (history.pushState === push) history.pushState = originalPush; if (history.replaceState === replace) history.replaceState = originalReplace; host.remove(); instances.delete(document); clearPrivate(); ui.replaceChildren(); memory.clear(); if (opened && opener?.isConnected) opener.focus();},
  };
  instances.set(document,{controller,settings,owner}); loadViews(); topLayer(); render();if(opened)void initialize(); return controller;
}
