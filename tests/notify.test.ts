import {createHmac} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {combineHandlers,createGitHubIssues,createWebhook,type ActivityHandler} from '../packages/host/src/notify';
import {ReviewStore} from '../packages/host/src/store';
import {installSqlite,SqliteBackend} from '../packages/host/src/sqlite';
let dir: string, backend: SqliteBackend, errors: unknown[];
const scope = {workspace: 'team',environment: 'preview'}, signal = () => AbortSignal.timeout(10000), id = () => crypto.randomUUID();
const store = (onActivity: ActivityHandler) => new ReviewStore(backend,async () => ({actor: {id: 'a',name: 'Alex <b>'},capabilities: {mentions: false,assignment: false,directory: false,editing: true}}),undefined,{onActivity,onActivityError: error => {errors.push(error);}});
const create = (target: ReviewStore,body = 'Ping @octocat <!channel> *now*') => target.create(scope,{idempotencyKey: id(),page: '/pricing',pageUrl: 'https://example.test/pricing',anchor: {kind: 'element',selector: 'h1',label: 'Pricing',quote: '',x: 0,y: 0},body},signal());
beforeEach(async () => {errors = []; dir = await mkdtemp(join(tmpdir(),'huddle-notify-')); installSqlite(join(dir,'f.sqlite')); backend = new SqliteBackend(join(dir,'f.sqlite'));});
afterEach(async () => {await backend.close(); await rm(dir,{recursive: true,force: true});});
function recorder(answer: () => Response = () => new Response('ok')) {const calls: {url: string; init: RequestInit; body: string}[] = []; return {calls,fetch: (async (url: unknown,init: RequestInit) => {calls.push({url: String(url),init,body: String(init.body)}); return answer();}) as typeof fetch};}
it('sends signed JSON with the committed thread and comment',async () => {
  const hook = recorder(), saved = await create(store(createWebhook({url: 'https://hooks.example/x',secret: 's3',fetch: hook.fetch}))), {body,init} = hook.calls[0]; expect(hook.calls).toHaveLength(1);
  expect(new Headers(init.headers).get('X-Huddle-Signature')).toBe('sha256=' + createHmac('sha256','s3').update(body).digest('hex')); expect(JSON.parse(body)).toMatchObject({event: {kind: 'created'},thread: {id: saved.thread.id},comment: {body: 'Ping @octocat <!channel> *now*'}}); expect(errors).toEqual([]);
});
it('formats Slack and Discord messages that cannot ping a channel',async () => {
  const slack = recorder(), discord = recorder(), target = store(combineHandlers(createWebhook({url: 'https://hooks.example/s',format: 'slack',fetch: slack.fetch}),createWebhook({url: 'https://hooks.example/d',format: 'discord',fetch: discord.fetch}))), saved = await create(target);
  await target.update(scope,saved.thread.id,{idempotencyKey: id(),expectedVersion: 1,status: 'resolved'},signal()); const text = JSON.parse(slack.calls[0].body).text; expect(text).toContain('&lt;!channel&gt;'); expect(text).not.toContain('<!channel>'); expect(text).toContain('<https://example.test/pricing|Open page>'); expect(JSON.parse(slack.calls[1].body).text).toContain('resolved this');
  expect(JSON.parse(discord.calls[0].body).allowed_mentions).toEqual({parse: []}); expect(errors).toEqual([]);
});
it('reports a failing or slow webhook without losing the feedback, and skips events you did not ask for',async () => {
  const down = recorder(() => new Response('no',{status: 500})), target = store(createWebhook({url: 'https://hooks.example/x',kinds: ['created'],fetch: down.fetch})), saved = await create(target); expect(errors).toHaveLength(1); expect(String(errors[0])).toContain('500'); await target.reply(scope,saved.thread.id,{idempotencyKey: id(),body: 'More'},signal()); expect(down.calls).toHaveLength(1);
  const hang = store(createWebhook({url: 'https://hooks.example/x',timeoutMs: 50,fetch: ((_url: unknown,init: RequestInit) => new Promise((_,reject) => init.signal!.addEventListener('abort',() => reject(init.signal!.reason)))) as never})); await create(hang); expect(errors).toHaveLength(2); expect((await target.list(scope,{},signal())).items).toHaveLength(2);
  expect(() => createWebhook({url: 'http://hooks.example/x'})).toThrow('HTTPS');
});
it('opens one GitHub issue per thread, comments replies, closes and reopens it',async () => {
  type Issue = {number: number; title: string; body: string; state: string; labels: string[]; comments: string[]}; const issues: Issue[] = [], auth = new Set<string | null>();
  const github = vi.fn(async (input: unknown,init: RequestInit) => {const url = new URL(String(input)), path = url.pathname.replace('/repos/acme/site',''), body = init.body ? JSON.parse(String(init.body)) : {}, number = Number(path.split('/')[2]), issue = issues.find(item => item.number === number); auth.add(new Headers(init.headers).get('Authorization'));
    if (init.method === 'GET') return Response.json(issues.filter(item => item.labels.includes(url.searchParams.get('labels')!))); if (path === '/issues') {issues.push({...body,number: issues.length + 7,state: 'open',comments: []}); return Response.json(issues.at(-1),{status: 201});} if (path.endsWith('/comments')) {issue!.comments.push(body.body); return Response.json({},{status: 201});} issue!.state = body.state; return Response.json(issue);}) as unknown as typeof fetch;
  const sync = () => createGitHubIssues({owner: 'acme',repo: 'site',token: 'test-token',fetch: github}), target = store(sync()), saved = await create(target); expect(issues).toHaveLength(1); expect(issues[0].body).toContain('- Element: `h1`'); expect(issues[0].body).not.toMatch(/@octocat/); expect(issues[0].body).toContain('\\<!channel>');
  await store(sync()).reply(scope,saved.thread.id,{idempotencyKey: id(),body: 'After a restart'},signal()); expect(issues).toHaveLength(1); expect(issues[0].comments[0]).toContain('> After a restart');
  const {thread} = await target.update(scope,saved.thread.id,{idempotencyKey: id(),expectedVersion: 2,status: 'resolved'},signal()); expect(issues[0].state).toBe('closed'); await target.update(scope,saved.thread.id,{idempotencyKey: id(),expectedVersion: thread.version,status: 'open'},signal()); expect(issues[0].state).toBe('open');
  await create(target,'Second'); expect(issues).toHaveLength(2); expect(auth).toEqual(new Set(['Bearer test-token'])); expect(errors).toEqual([]);
});
it('opens one GitHub issue when a reply arrives while it is being created, and keeps long discussions within its size limit',async () => {
  const issues: {number: number; body: string; labels: string[]}[] = [], comments: string[] = []; let release = () => {}; const gate = new Promise<void>(done => {release = done;});
  const github = (async (input: unknown,init: RequestInit) => {const path = new URL(String(input)).pathname, body = init.body ? JSON.parse(String(init.body)) : {}; if (init.method === 'GET') return Response.json(issues); if (path.endsWith('/comments')) {comments.push(body.body); return Response.json({},{status: 201});} await gate; if (body.body.length > 65536) return Response.json({},{status: 422}); issues.push({...body,number: issues.length + 1}); return Response.json(issues.at(-1),{status: 201});}) as typeof fetch;
  const saved = await create(store(async () => {})), sync = createGitHubIssues({owner: 'acme',repo: 'site',token: 'test-token',fetch: github}), long = 'x'.repeat(90000), base = await backend.snapshot(signal(),async tx => (await tx.get<import('../packages/shared/src/collaboration').Thread>('threads',scope,saved.thread.id))!.data);
  const comment = {...saved.comments.items[0],body: long}, context = {thread: async () => ({thread: base,comments: [comment]})}, event = (kind: 'created' | 'replied') => ({kind,threadId: base.id,scope,actor: {id: 'a',name: 'Alex'}}) as never;
  const both = Promise.all([sync(event('created'),context),sync(event('replied'),context)]); await new Promise(done => setTimeout(done,20)); release(); await both;
  expect(issues).toHaveLength(1); expect(issues[0].body).toMatch(/<!-- huddle-thread:\S+ -->\n$/); expect(comments).toHaveLength(1); expect(comments[0].length).toBeLessThan(65536);
});
