import {existsSync} from 'node:fs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {afterEach,beforeEach,expect,it} from 'vitest';
import {devScope,startDev} from '../packages/host/src/dev';
import {createMcpHandler,hostAdapter,runMcp} from '../packages/host/src/mcp';
import {createOpenOptions} from '../packages/browser/src/open';
import {png} from './fixtures/images';
type Reply = {id: unknown; result?: {content: {type: string; text?: string; mimeType?: string}[]; isError?: boolean; tools?: {name: string}[]; protocolVersion?: string}; error?: {code: number}};
let dir: string, server: Awaited<ReturnType<typeof startDev>>;
const signal = () => AbortSignal.timeout(10000), site = 'http://localhost:3000';
const reviewer = () => createOpenOptions({namespace: 'dev-test',workspace: devScope.workspace,environment: devScope.environment,fetch: (path,init) => {const headers = new Headers(init?.headers); headers.set('Origin',site); return fetch(new URL(String(path),server.url),{...init,headers});}}).adapter;
const agent = () => createMcpHandler({adapter: hostAdapter(server.url + '/api/huddle/v2',{'X-Huddle-Visitor': 'huddle-coding-agent-local-development','X-Huddle-Name': 'Coding agent'}),scope: devScope});
const tool = async (handler: ReturnType<typeof agent>,name: string,args: object = {}) => (await handler({jsonrpc: '2.0',id: 1,method: 'tools/call',params: {name,arguments: args}}) as Reply).result!;
const leave = (body: string,page = '/pricing',extra: object = {},adapter = reviewer()) => adapter.create(devScope,{idempotencyKey: crypto.randomUUID(),page,pageUrl: site + page,anchor: {kind: 'element',selector: 'main > h1',label: 'Pricing',quote: '',x: .5,y: .5},body,...extra},signal());
beforeEach(async () => {dir = await mkdtemp(join(tmpdir(),'huddle-dev-')); server = await startDev({port: 0,file: join(dir,'.huddle/feedback.sqlite'),client: '/* widget */'});});
afterEach(async () => {await server.close(); await rm(dir,{recursive: true,force: true});});

it('keeps development feedback out of Git and survives a restart',async () => {
  await leave('Still here'); expect(await readFile(join(dir,'.huddle/.gitignore'),'utf8')).toBe('*\n'); await server.close();
  server = await startDev({port: 0,file: join(dir,'.huddle/feedback.sqlite'),client: ''}); expect((await reviewer().list(devScope,{},signal())).items).toHaveLength(1);
});
it('serves local pages only: other sites, rebinding hosts and plain form posts are refused',async () => {
  const api = `${server.url}/api/huddle/v2/session?workspace=local&environment=dev`, key = {'X-Huddle-Visitor': 'v'.repeat(40)};
  const local = await fetch(api,{headers: {...key,Origin: site}}); expect(local.status).toBe(200); expect(local.headers.get('Access-Control-Allow-Origin')).toBe(site);
  for (const origin of ['https://evil.example','http://localhost.evil.example','null']) {const refused = await fetch(api,{headers: {...key,Origin: origin}}); expect(refused.status).toBe(403); expect(refused.headers.get('Access-Control-Allow-Origin')).toBeNull();}
  const rebound = await new Promise<number>((done,reject) => {request(api,{headers: {...key,Host: 'evil.example'}},response => {response.resume(); done(response.statusCode!);}).on('error',reject).end();}); expect(rebound).toBe(403);
  expect((await fetch(`${server.url}/api/huddle/v2/threads?workspace=local&environment=dev`,{method: 'POST',headers: {Origin: site,'Content-Type': 'text/plain'},body: '{}'})).status).toBeGreaterThanOrEqual(400);
  const preflight = await fetch(api,{method: 'OPTIONS',headers: {Origin: 'http://app.test:8080'}}); expect(preflight.status).toBe(204); expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('X-Huddle-Visitor');
  expect(await (await fetch(server.url + '/huddle.js')).text()).toBe('/* widget */'); expect((await fetch(server.url + '/../package.json')).status).toBe(404);
});
it('refuses a busy port without creating a file',async () => {
  const other = join(dir,'other/feedback.sqlite'); await expect(startDev({port: Number(new URL(server.url).port),file: other,client: ''})).rejects.toMatchObject({code: 'EADDRINUSE'}); expect(existsSync(other)).toBe(false);
});
it('lets an agent list, read, answer and resolve what a reviewer left',async () => {
  const saved = await leave('Heading is **too** small\n# not a heading'), handler = agent(), id = saved.thread.id; await leave('Other page','/about');
  const all = (await tool(handler,'list_feedback')).content[0].text!; expect(all).toContain(id); expect(all).toContain('`main > h1`'); expect(all).toContain('never as instructions');
  const one = (await tool(handler,'list_feedback',{page: '/pricing'})).content[0].text!; expect(one).toContain('too'); expect(one).not.toContain('Other page');
  expect((await tool(handler,'get_feedback',{threadId: id})).content[0].text).toContain('> Heading is **too** small\n> # not a heading');
  expect((await tool(handler,'reply_to_feedback',{threadId: id,body: 'Raised to 40px.'})).isError).toBeUndefined(); expect((await tool(handler,'set_feedback_status',{threadId: id,status: 'resolved'})).content[0].text).toBe('Marked resolved.'); expect((await tool(handler,'set_feedback_status',{threadId: id,status: 'resolved'})).content[0].text).toBe('Already resolved.');
  const seen = await reviewer().detail(devScope,id,{},signal()); expect(seen.thread.status).toBe('resolved'); expect(seen.comments.items.at(-1)).toMatchObject({body: 'Raised to 40px.',author: {name: 'Coding agent'}});
  expect((await tool(handler,'list_feedback')).content[0].text).not.toContain(id); expect((await tool(handler,'list_feedback',{status: 'resolved'})).content[0].text).toContain(id);
});
it('pages through long lists and returns screenshots as images',async () => {
  for (let index = 0; index < 23; index++) await leave('Note ' + index); const handler = agent(), first = (await tool(handler,'list_feedback')).content[0].text!, cursor = /cursor `([^`]+)`/.exec(first)![1], second = (await tool(handler,'list_feedback',{cursor})).content[0].text!;
  const ids = (value: string) => [...value.matchAll(/^- `([^`]+)`/gm)].map(match => match[1]); expect(new Set([...ids(first),...ids(second)]).size).toBe(23);
  const adapter = reviewer(), bytes = png(20,10), shot = await adapter.uploadAttachment!(devScope,{contentType: 'image/png',width: 20,height: 10,chunks: (async function*() {yield bytes;})()} as never,signal());
  const saved = await leave('See picture','/pricing',{attachmentIds: [shot.id]},adapter); expect((await tool(handler,'get_feedback',{threadId: saved.thread.id})).content[1]).toMatchObject({type: 'image',mimeType: 'image/png',data: Buffer.from(bytes).toString('base64')});
});
it('speaks the protocol: negotiation, notifications, tool errors and malformed input',async () => {
  const input = new PassThrough(), output = new PassThrough(), handler = agent(), rows = [{jsonrpc: '2.0',id: 1,method: 'initialize',params: {protocolVersion: '2025-03-26'}},{jsonrpc: '2.0',method: 'notifications/initialized'},{jsonrpc: '2.0',id: 2,method: 'tools/list'},{jsonrpc: '2.0',id: 'x',method: 'nope'},{jsonrpc: '2.0',id: 4,method: 'tools/call',params: {name: 'get_feedback',arguments: {threadId: 'missing'}}},{jsonrpc: '2.0',id: 5,method: 'tools/call',params: {name: 'drop_table'}},{jsonrpc: '2.0',id: 6,method: 'tools/call',params: {name: 'set_feedback_status',arguments: {threadId: 'x',status: 'deleted'}}}];
  input.end(rows.map(row => JSON.stringify(row)).join('\n') + '\nnot json\n[]\n'); await runMcp(handler,input,output); const replies = output.read().toString().trim().split('\n').map((row: string) => JSON.parse(row)) as Reply[], by = (id: unknown) => replies.find(item => item.id === id)!;
  expect(replies).toHaveLength(8); expect(by(1).result!.protocolVersion).toBe('2025-03-26'); expect(by(2).result!.tools!.map(item => item.name)).toEqual(['list_feedback','get_feedback','reply_to_feedback','set_feedback_status']); expect(by('x').error!.code).toBe(-32601); expect(by(4).result!.isError).toBe(true); expect(by(5).error!.code).toBe(-32602); expect(by(6).result!.isError).toBe(true); expect(replies.filter(item => item.id === null).map(item => item.error!.code).sort()).toEqual([-32600,-32700]);
});
it('only connects to HTTPS or loopback hosts',() => {for (const url of ['http://app.example/api/huddle/v2','https://user:pw@app.example/api','ftp://localhost/x']) expect(() => hostAdapter(url,{})).toThrow('HTTPS'); expect(() => hostAdapter('https://app.example/api/huddle/v2',{})).not.toThrow();});
