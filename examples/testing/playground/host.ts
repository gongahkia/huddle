import express,{type Express} from 'express';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {ReviewStore,createAnonymousIdentity,CollaborationError,type Backend,type Capabilities,type Identity,type Scope} from '../../../packages/host/src/store';
import type {ActivityEvent} from '../../../packages/shared/src/collaboration';
import {createExpressMiddleware} from '../../../packages/host/src/express';

// this fictional host shares only the browser fixture's explicitly disposable backend.
export async function addPlayground(app:Express,backend:Backend,origin:string) {
  const csrf = randomUUID(), full = {directory:true,mentions:true,assignment:true,commentColors:true,editing:true,reactions:true,richText:true,search:true,attachments:true,flows:true,triage:true,journey:true} as Capabilities, basic: Capabilities = {directory:false,mentions:false,assignment:false,commentColors:true,attachments:false,flows:false,triage:false,journey:false};
  const activity: (ActivityEvent & {at:string})[] = [], onActivity = (event:ActivityEvent) => {activity.unshift({...event,at:new Date().toISOString()}); activity.length = Math.min(activity.length,30);}; // fictional notification sink for the onActivity hook
  const actors = {alex:{id:'playground:alex',name:'Alex Rivera'},morgan:{id:'playground:morgan',name:'Morgan Chen'},guest:{id:'playground:guest',name:'Guest'}};
  const members:Identity[] = [actors.alex,actors.morgan,...Array.from({length:62},(_,n) => ({id:`playground:member:${n}`,name:`Sample teammate ${n+1}`}))];
  type Fault = 'normal'|'slow'|'unavailable'|'writes'|'expired';
  type Session = {actor:Identity;guest:boolean;workspace:string;capabilities:typeof full;fault:Fault;anonymous?:boolean;placeholderName?:string};
  const sessions = new Map<string,Session>();
  const directoryMembers=()=>[...new Map([...members,...[...sessions.values()].filter(value=>value.anonymous).map(value=>value.actor)].map(member=>[member.id,member])).values()];
  const directory = {async lookup(_scope:Scope,ids:string[]) {return directoryMembers().filter(member => ids.includes(member.id));},async list(_scope:Scope,query:{search?:string;cursor?:string}) {const offset = Number(query.cursor || 0); if(!Number.isSafeInteger(offset)||offset<0) throw new CollaborationError('validation','Invalid member cursor.');const found = directoryMembers().filter(member => !query.search || member.name.toLowerCase().includes(query.search.toLowerCase()));return {items:found.slice(offset,offset+50),nextCursor:offset+50<found.length?String(offset+50):null};}};
  const seed = new ReviewStore(backend,async () => ({actor:actors.alex,capabilities:full}),directory), signal = new AbortController().signal;
  for(const workspace of ['playground','playground-busy']) {
    const scope = {workspace,environment:'preview'}, page = '/playground/app/overview';
    const add = (key:string,label:string,body:string,extra:Partial<Parameters<ReviewStore['create']>[1]>={}) => seed.create(scope,{idempotencyKey:`${workspace}:${key}`,page,pageUrl:origin+page,anchor:{kind:'element',selector:`[data-huddle-id="${key}"]`,stableKey:`[data-huddle-id="${key}"]`,tag:key==='settings-target'?'h1':'h2',label,quote:'',x:.5,y:.5},body,...extra},signal);
    for(let n=0;n<3;n++) await add('shared-target','Launch checklist', ['Can we make this heading easier to scan?','Three discussions share this exact target. Each badge should remain reachable.','Keyboard check: focus this pin, read its preview, then open the discussion.'][n],{idempotencyKey:`${workspace}:shared:${n}`});
    const long = await add('summary-copy','A calmer release week','A long discussion for checking replies, history, mentions, wrapping and pagination. Keep the original feedback visible when you resize the page.');
    const peer = new ReviewStore(backend,async () => ({actor:actors.morgan,capabilities:full}),directory);
    for(let n=0;n<64;n++) await peer.reply(scope,long.thread.id,{idempotencyKey:`${workspace}:reply:${n}`,body:n===63?'Latest reply: thanks Alex — let’s try the narrower layout. 👋':'Review note '+(n+1)+': readable spacing, clear actions and predictable keyboard focus.',mentions:n===0?[actors.alex.id]:[]},signal);
    await seed.update(scope,long.thread.id,{idempotencyKey:`${workspace}:assign`,expectedVersion:long.thread.version+64,assigneeId:actors.morgan.id},signal);
    const resolved = await add('completed-target','Ready for review','This resolved discussion should appear when Show resolved is enabled.'); await seed.update(scope,resolved.thread.id,{idempotencyKey:`${workspace}:resolve`,expectedVersion:resolved.thread.version,status:'resolved'},signal);
    await add('changing-target','Delivery notes','Try renaming, hiding or removing this heading using the example controls. Locate and reattach must stay useful.');
    await add('dialog-target','Notification preferences','This pin belongs inside a native dialog. Open Preferences to inspect it.');
    await add('settings-target','Workspace defaults','A discussion on the Settings page.',{page:'/playground/app/settings',pageUrl:origin+'/playground/app/settings'});
    // ADR 0003 part A samples: markdown-lite, reactions, an edited and a deleted comment
    if(workspace==='playground') {const rich = await add('activity-panel','Scrollable activity','**Spacing** in the activity list feels *tight* on narrow screens:\n\n- rows touch the divider\n- timestamps wrap\n\nCompare with `gap: 12px` and the [WCAG target size note](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).',{format:'markdown-lite'});
    await peer.react(scope,rich.thread.id,rich.comments.items[0].id,{idempotencyKey:`${workspace}:react:1`,emoji:'👍',on:true},signal); await seed.react(scope,rich.thread.id,rich.comments.items[0].id,{idempotencyKey:`${workspace}:react:2`,emoji:'👀',on:true},signal);
    const removed = await peer.reply(scope,rich.thread.id,{idempotencyKey:`${workspace}:removed`,body:'Posted in the wrong thread.'},signal);
    await peer.deleteComment(scope,rich.thread.id,removed.comments.items.find(item => item.body==='Posted in the wrong thread.')!.id,{idempotencyKey:`${workspace}:delete`},signal);
    const edited = await peer.reply(scope,rich.thread.id,{idempotencyKey:`${workspace}:edited`,body:'Agreed, 8px is to small.'},signal), editedId = edited.comments.items.find(item => item.body==='Agreed, 8px is to small.')!.id;
    await peer.editComment(scope,rich.thread.id,editedId,{idempotencyKey:`${workspace}:edit`,body:'Agreed — 8px is too small. Try 12px.'},signal);}
    const embeds = {page:'/playground/app/embeds',pageUrl:origin+'/playground/app/embeds'};
    await add('frame-cta','Read the notes','A pin inside a same-origin frame. Scroll the frame and the page.',{...embeds,idempotencyKey:`${workspace}:frame`,anchor:{kind:'element',selector:'[data-huddle-id="frame-cta"]',stableKey:'[data-huddle-id="frame-cta"]',tag:'button',label:'Read the notes',quote:'',x:.5,y:.5,frames:['[id="release-frame"]']}});
    await add('badge-status','On track','A pin inside an open shadow root.',{...embeds,idempotencyKey:`${workspace}:shadow`,anchor:{kind:'element',selector:'[data-huddle-id="badge-status"]',stableKey:'[data-huddle-id="badge-status"]',tag:'strong',label:'On track',quote:'',x:.5,y:.5,shadowHosts:['[id="team-badge"]']}});
    await add('trend-chart','Weekly progress chart','A region pin on the canvas: the last two weeks look flat.',{...embeds,idempotencyKey:`${workspace}:canvas`,anchor:{kind:'region',selector:'[id="trend-chart"]',tag:'canvas',label:'Weekly progress chart',quote:'',x:.7,y:.15,region:{width:.25,height:.4}}});
    // ADR 0003 part C: a three-page flow, a step thread with a journey trail and an in-progress thread for the board
    const at = new Date().toISOString(), url = (name:string) => ({page:`/playground/app/${name}`,pageUrl:`${origin}/playground/app/${name}`});
    const flow = await seed.createFlow(scope,{idempotencyKey:`${workspace}:flow`,name:'Release review walkthrough',description:'Overview → Settings → Billing. Walk each step and leave feedback where the journey breaks.',steps:[{...url('overview'),title:'Overview',anchor:{kind:'element',selector:'[data-huddle-id="summary-copy"]',stableKey:'[data-huddle-id="summary-copy"]',tag:'h2',label:'A calmer release week',quote:'',x:.5,y:.5}},{...url('settings'),title:'Workspace settings'},{...url('billing'),title:'Billing plan',anchor:{kind:'element',selector:'[data-huddle-id="billing-plan"]',stableKey:'[data-huddle-id="billing-plan"]',tag:'h2',label:'Team plan',quote:'',x:.5,y:.5}}]},signal);
    await add('billing-plan','Team plan','Seat count is easy to miss after switching from Settings.',{...url('billing'),flowId:flow.flow.id,flowStepId:flow.flow.steps[2].id,journey:[{page:'/playground/app/overview',action:'navigate',at},{page:'/playground/app/overview',action:'click',label:'Settings',at},{page:'/playground/app/settings',action:'navigate',at},{page:'/playground/app/billing',action:'navigate',at}],anchor:{kind:'element',selector:'[data-huddle-id="billing-plan"]',stableKey:'[data-huddle-id="billing-plan"]',tag:'h2',label:'Team plan',quote:'',x:.5,y:.5,viewport:{width:390,height:844}}});
    const progress = await add('settings-progress','Profile and notifications','Being fixed now: the save button label should say what it saves.',{...url('settings'),anchor:{kind:'element',selector:'#settings-form h2',tag:'h2',label:'Profile and notifications',quote:'',x:.5,y:.5,viewport:{width:1280,height:800}}});
    await seed.update(scope,progress.thread.id,{idempotencyKey:`${workspace}:progress`,expectedVersion:1,status:'in_progress',assigneeId:actors.morgan.id},signal);
    if(workspace==='playground-busy') for(let n=0;n<65;n++) await add('shared-target','Launch checklist',`Busy workspace note ${n+1}: thread paging and dense shared anchors.`,{idempotencyKey:`${workspace}:busy:${n}`});
  }
  function session(request:Request):Session {const record = sessions.get(request.headers.get('X-Playground-Session') || ''); if(!record) throw new CollaborationError('unauthenticated','Choose a playground reviewer.');return record;}
  function protect(request:{get(name:string):string|undefined}) {return request.get('Origin')===origin && request.get('X-Playground-CSRF')===csrf;}
  app.get('/playground/config',(_request,response) => response.json({csrf,disposable:true}));
  app.get('/playground/activity',(request,response) => {if(request.get('X-Playground-CSRF')!==csrf) {response.sendStatus(403);return;} response.json({items:activity.map(event => ({kind:event.kind,workspace:event.scope.workspace,actor:event.actor.name,recipients:event.recipients.map(item => item.name),at:event.at}))});});
  app.post('/playground/session',express.json({limit:'4kb'}),(request,response) => {
    if(!protect(request)) {response.sendStatus(403);return;}
    const {reviewer,scenario,capabilities} = request.body || {};
    if((!Object.hasOwn(actors,reviewer)&&reviewer!=='anonymous') || !['populated','empty','busy','isolated'].includes(scenario) || !['full','basic'].includes(capabilities)) {response.sendStatus(400);return;}
    const prior=sessions.get(request.get('X-Playground-Session')||''),anonymous=reviewer==='anonymous',actor=anonymous?(prior?.anonymous?prior.actor:createAnonymousIdentity()):actors[reviewer as keyof typeof actors],placeholderName=anonymous?(prior?.placeholderName||actor.name):undefined;
    const token = randomUUID(), workspace = scenario==='isolated'?(prior?.workspace.startsWith('playground-isolated-')?prior.workspace:'playground-isolated-'+randomUUID()):scenario==='empty'?'playground-empty':scenario==='busy'?'playground-busy':'playground'; // isolated: disposable per-tab workspace for automated tests
    if(sessions.size>=256) sessions.delete(sessions.keys().next().value!);
    sessions.set(token,{actor,workspace,guest:reviewer==='guest',capabilities:capabilities==='full'?full:basic,fault:'normal',anonymous,placeholderName});response.json({token,actor,workspace,anonymous});
  });
  app.post('/playground/name',express.json({limit:'4kb'}),(request,response)=>{
    if(!protect(request)){response.sendStatus(403);return;}const record=sessions.get(request.get('X-Playground-Session')||''),name=request.body?.name;if(!record?.anonymous){response.sendStatus(403);return;}if(typeof name!=='string'||name.trim().length>80||[...name].some(character=>character.charCodeAt(0)<32||character.charCodeAt(0)===127)){response.sendStatus(400);return;}record.actor.name=name.trim()||record.placeholderName!;response.json({actor:record.actor});
  });
  app.post('/playground/control',express.json({limit:'4kb'}),(request,response) => {
    if(!protect(request)) {response.sendStatus(403);return;} const record = sessions.get(request.get('X-Playground-Session') || ''), fault = request.body?.fault;
    if(!record || !['normal','slow','unavailable','writes','expired'].includes(fault)) {response.sendStatus(400);return;}record.fault=fault;response.json({fault});
  });
  app.use(createExpressMiddleware({basePath:'/api/playground/v2',origin,async api(request,requestSignal) {
    const record = session(request);
    if(record.fault==='slow') await new Promise<void>((done,reject) => {const abort=()=>{clearTimeout(timer);reject(requestSignal.reason);},timer=setTimeout(()=>{requestSignal.removeEventListener('abort',abort);done();},1200);if(requestSignal.aborted) abort();else requestSignal.addEventListener('abort',abort,{once:true});});
    if(record.fault==='unavailable') throw new CollaborationError('unavailable','Playground: the sample service is unavailable. Switch Service back to Normal.');
    if(record.fault==='expired') throw new CollaborationError('unauthenticated','Playground: this review session has expired. Switch Service back to Normal and check access again.');
    return new ReviewStore(backend,async scope => {if(record.guest) throw new CollaborationError('forbidden','Playground: guests can browse the example but cannot review.');if(scope.workspace!==record.workspace||scope.environment!=='preview') throw new CollaborationError('forbidden','This playground scope is unavailable.');return {actor:record.actor,capabilities:record.capabilities};},directory,{onActivity});
  },async verifyMutation(request) {const record=session(request);if(request.headers.get('Origin')!==origin||request.headers.get('X-Playground-CSRF')!==csrf) throw new CollaborationError('forbidden','Playground mutation protection failed.');if(record.fault==='writes' && new URL(request.url).pathname!=='/api/playground/v2/exports') throw new CollaborationError('unavailable','Playground: this write failed. Your draft is kept. Switch Service back to Normal to retry.');}}));
  const root = resolve('dist/examples/testing/playground');
  const html = (file:string) => async (_request:express.Request,response:express.Response) => {
    const nonce=randomUUID(),partner=origin.replace('//localhost:','//127.0.0.1:');response.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; connect-src 'self'; frame-src 'self' blob: ${partner}; frame-ancestors 'self'${file==='frame.html'?' '+origin:''}; img-src 'self' blob: data:; base-uri 'none'; form-action 'self'`);response.type('html').send((await readFile(resolve(root,file),'utf8')).replaceAll('__HUDDLE_NONCE__',nonce));
  };
  app.get(['/playground','/playground/'],html('index.html'));
  app.get(['/playground/app/overview','/playground/app/settings','/playground/app/embeds','/playground/app/billing'],html('app.html'));
  app.get('/playground/app/frame',html('frame.html'));
  app.use('/playground',express.static(root,{index:false}));
}
