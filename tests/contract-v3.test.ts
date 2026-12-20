import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {expect,it} from 'vitest';
import {parseFeedbackSnapshot} from '../packages/shared/src/portable';
import {httpSchemas} from '../packages/shared/src/protocol';
import {collections} from '../packages/shared/src/store/backend';
import {installSqlite,SqliteBackend} from '../packages/host/src/sqlite';
import {ReviewStore} from '../packages/host/src/store';
import type {AttachmentRef,Comment,FeedbackSnapshot,Flow,Thread} from '../packages/shared/src/collaboration';

const at = '2026-12-20T00:00:00Z', actor = {id: 'host:ux/1',name: 'Sam'};
const shot: AttachmentRef = {id: 'att/1',contentType: 'image/png',bytes: 1024,width: 800,height: 600,digest: 'a'.repeat(64),capture: {method: 'dom',viewport: {width: 1280,height: 800},devicePixelRatio: 2,region: {x: .1,y: .1,width: .5,height: .5}}};
function v3(): FeedbackSnapshot {
  const comment: Comment = {id: 'c/1',threadId: 't/1',author: actor,body: '**Spacing** is off',format: 'markdown-lite',mentions: [],createdAt: at,editedAt: at,reactions: [{emoji: '👍',count: 2,reacted: true}],attachments: [shot]};
  const tombstone: Comment = {id: 'c/2',threadId: 't/1',author: actor,body: '',mentions: [],createdAt: '2026-12-19T00:00:00Z',deletedAt: at};
  const thread: Thread = {id: 't/1',workspace: 'team',environment: 'preview',page: '/checkout',pageUrl: 'https://example.test/checkout',anchor: {kind: 'region',selector: 'canvas#chart',label: 'Chart',quote: '',x: .2,y: .3,region: {width: .1,height: .1},frames: ['iframe#app'],shadowHosts: ['app-shell']},status: 'in_progress',assignee: null,createdBy: actor,createdAt: at,updatedAt: at,version: 3,commentCount: 2,latestComment: comment,flowId: 'f/1',flowStepId: 's/2',journey: [{page: '/cart',action: 'navigate',at},{page: '/cart',action: 'click',label: 'Checkout',at}]};
  const flow: Flow = {id: 'f/1',workspace: 'team',environment: 'preview',name: 'Checkout',status: 'open',threadId: 't/1',steps: [{id: 's/1',page: '/cart',pageUrl: 'https://example.test/cart',title: 'Cart'},{id: 's/2',page: '/checkout',pageUrl: 'https://example.test/checkout',title: 'Pay',threadId: 't/1',attachment: shot}],createdBy: actor,createdAt: at,updatedAt: at,version: 1};
  return {schema: 'huddle.feedback.v3',datasetId: 'd',snapshot: {id: 'snap',createdAt: at,scope: {workspace: 'team',environments: ['preview']}},contentIsUntrustedUserInput: true,complete: true,
    counts: {threads: 1,comments: 2,history: 0,flows: 1,attachments: 1},threads: [thread],comments: [comment,tombstone],history: [],flows: [flow],attachments: [{...shot,data: 'aGk='}]};
}
const parse = (data: unknown) => parseFeedbackSnapshot(JSON.stringify(data));
it('round-trips v3 records: rich text, edits, tombstones, reactions, attachments, region/frame/shadow anchors, flows, triage and journeys',() => {
  const data = v3(); expect(parse(data)).toEqual(data);
});
it('rejects inconsistent v3 snapshots',() => {
  const data = v3();
  expect(() => parse({...data,schema: 'huddle.feedback.v2'})).toThrow('v3');
  expect(() => parse({...data,counts: {...data.counts,flows: 0}})).toThrow('flows count');
  expect(() => parse({...data,attachments: []})).toThrow();
  expect(() => parse({...data,threads: [{...data.threads[0],flowId: 'missing'}]})).toThrow('Dangling flow');
  expect(() => parse({...data,flows: [{...data.flows![0],steps: [{...data.flows![0].steps[0],pageUrl: 'javascript:alert(1)'}]}]})).toThrow();
  expect(() => parse({...data,comments: [data.comments[0],{...data.comments[1],deletedAt: undefined}]})).toThrow();
  expect(() => parse({...data,comments: [{...data.comments[0],reactions: [{emoji: '💩',count: 1,reacted: false}]},data.comments[1]]})).toThrow();
});
it('validates v3 HTTP inputs and keeps v2 requests valid',() => {
  expect(httpSchemas.Reply.parse({idempotencyKey: 'k',body: 'ok'})).toEqual({idempotencyKey: 'k',body: 'ok'});
  expect(() => httpSchemas.React.parse({idempotencyKey: 'k',emoji: '🙂',on: true})).toThrow();
  expect(() => httpSchemas.EditComment.parse({idempotencyKey: 'k',body: ''})).toThrow();
  expect(() => httpSchemas.SearchQuery.parse({text: 'x',limit: 51})).toThrow();
  expect(httpSchemas.Session.shape.capabilities.parse({mentions: false,assignment: false,directory: false,flows: true,moderation: false})).toMatchObject({flows: true});
  expect(() => httpSchemas.Session.shape.capabilities.parse({mentions: false,assignment: false,directory: false,telepathy: true})).toThrow();
});
it('upgrades a schema 1 SQLite store additively only through explicit installation',async () => {
  const directory = await mkdtemp(join(tmpdir(),'huddle-upgrade-')), path = join(directory,'feedback.sqlite');
  try {
    installSqlite(path); const auth = async () => ({actor,capabilities: {mentions: false,assignment: false,directory: false}}), scope = {workspace: 'team',environment: 'preview'}, signal = new AbortController().signal;
    let backend = new SqliteBackend(path); const saved = await new ReviewStore(backend,auth).create(scope,{idempotencyKey: 'k',page: '/',pageUrl: 'https://example.test/',anchor: {kind: 'page',selector: 'body',label: 'Page',quote: '',x: 0,y: 0},body: 'Before upgrade'},signal); const dataset = backend.datasetId; await backend.close();
    const db = new DatabaseSync(path); db.exec("UPDATE huddle_meta SET value='1' WHERE key='schema'"); for (const name of ['flows','attachments','blobs','reactions']) db.exec(`DROP TABLE huddle_${name}`); db.close(); // simulate a schema 1 installation
    expect(() => new SqliteBackend(path)).toThrow('out of date');
    installSqlite(path); backend = new SqliteBackend(path); expect(backend.datasetId).toBe(dataset);
    expect((await new ReviewStore(backend,auth).detail(scope,saved.thread.id,{},signal)).comments.items[0].body).toBe('Before upgrade');
    await backend.transaction(scope,signal,async tx => {for (const name of ['flows','attachments','blobs','reactions'] as const) {expect(collections).toContain(name); await tx.put(name,{...scope,id: 'probe',time: at,data: {}},true);}}); await backend.close();
    const check = new DatabaseSync(path); expect(check.prepare("SELECT value FROM huddle_meta WHERE key='schema'").get()).toEqual({value: '2'}); check.close();
    const future = new DatabaseSync(path); future.exec("UPDATE huddle_meta SET value='9' WHERE key='schema'"); future.close(); expect(() => installSqlite(path)).toThrow('Unsupported');
  } finally {await rm(directory,{recursive: true,force: true});}
});
