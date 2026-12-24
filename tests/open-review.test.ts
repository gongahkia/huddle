// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {createOpenOptions} from '../packages/browser/src/open';
import {openReview} from '../packages/host/src/open';
const key = 'k'.repeat(48), headers = (extra: Record<string,string> = {}) => new Headers({'X-Huddle-Visitor': key,...extra}), ask = (extra?: Record<string,string>) => new Request('https://site.example/api',{method: 'POST',headers: headers(extra)});
const review = openReview({origin: 'https://site.example',workspace: 'team',environments: ['preview']}), scope = {workspace: 'team',environment: 'preview'};
afterEach(() => {localStorage.clear(); vi.restoreAllMocks();});
it('derives a stable reviewer from a secret that never appears in their ID',async () => {
  const first = await review.authorize(ask({'X-Huddle-Name': encodeURIComponent('Ada 汉字')}),scope), again = await review.authorize(ask(),scope); expect(first.actor.name).toBe('Ada 汉字'); expect(again.actor.id).toBe(first.actor.id); expect(again.actor.name).toMatch(/^\w+ \w+$/); expect(first.actor.id).not.toContain(key);
  expect((await review.authorize(new Request('https://site.example',{headers: {'X-Huddle-Visitor': 'z'.repeat(48)}}),scope)).actor.id).not.toBe(first.actor.id);
});
it('opens only the named scope and refuses anonymous or cross-origin writes',async () => {
  for (const other of [{...scope,environment: 'production'},{...scope,workspace: 'private'}]) await expect(review.authorize(ask(),other)).rejects.toMatchObject({code: 'forbidden'});
  await expect(review.authorize(new Request('https://site.example'),scope)).rejects.toMatchObject({code: 'unauthenticated'}); await expect(review.authorize(ask({'X-Huddle-Name': '%00bad'}),scope)).rejects.toMatchObject({code: 'validation'});
  expect(() => openReview({origin: 'https://site.example',workspace: 'team',environments: []})).toThrow();
  const from = (origin?: string) => ({headers: {get: (name: string) => name === 'Origin' ? origin ?? null : name === 'X-Huddle-Visitor' ? key : null}}) as never; await expect(review.verifyMutation(from('https://site.example'))).resolves.toBeUndefined(); for (const origin of ['https://evil.example',undefined,'null']) await expect(review.verifyMutation(from(origin))).rejects.toMatchObject({code: 'forbidden'});
});
it('remembers one browser identity, including a chosen name, and still works when storage is blocked',async () => {
  const sent: Headers[] = [], fetcher = vi.fn(async (_path: unknown,init?: RequestInit) => {sent.push(new Headers(init?.headers)); return new Response('{}');}) as unknown as typeof fetch, make = () => createOpenOptions({namespace: 'site',workspace: 'team',environment: 'preview',fetch: fetcher}), signal = new AbortController().signal;
  const first = make(); await first.adapter.session(scope,signal); await first.onDisplayNameChange!('Ada 汉字',signal); await make().adapter.session(scope,signal);
  expect(sent[1].get('X-Huddle-Visitor')).toBe(sent[0].get('X-Huddle-Visitor')); expect(decodeURIComponent(sent[1].get('X-Huddle-Name')!)).toBe('Ada 汉字');
  vi.spyOn(Storage.prototype,'getItem').mockImplementation(() => {throw new Error('blocked');}); vi.spyOn(Storage.prototype,'setItem').mockImplementation(() => {throw new Error('blocked');}); const blocked = make(); await blocked.adapter.session(scope,signal); await blocked.adapter.session(scope,signal); expect(sent[2].get('X-Huddle-Visitor')).toMatch(/^[\w-]{32,}$/); expect(sent[3].get('X-Huddle-Visitor')).toBe(sent[2].get('X-Huddle-Visitor'));
});
