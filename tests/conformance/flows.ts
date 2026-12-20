import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {CollaborationError,type Capabilities,type Create,type CreateFlow,type Identity,type JourneyStep,type Scope} from '../../packages/shared/src/collaboration';
import {ReviewStore,type Authorize} from '../../packages/host/src/store';
import type {StorageFixture} from './storage';
import {emptyMapping,finishImport,snapshot,uploadBytes} from '../fixtures/portable';

// ADR 0003 part C: flows, triage and journey across every storage backend.
export function flowConformance(name: string,fixture: () => Promise<StorageFixture>) {
  describe(`${name} flow, triage and journey conformance`,() => {
    let f: StorageFixture, caps: Partial<Capabilities>, actor: Identity;
    const scope: Scope = {workspace: 'flows-team',environment: 'preview'}, other: Scope = {...scope,environment: 'production'}, signal = () => new AbortController().signal;
    const base = {mentions: false,assignment: false,directory: false};
    const authorize: Authorize = async () => {if (!actor) throw new CollaborationError('forbidden','No session.'); return {actor,capabilities: {...base,...caps}};};
    const store = () => new ReviewStore(f.backend,authorize);
    const step = (n: number,patch: Partial<CreateFlow['steps'][number]> = {}) => ({page: `/checkout/${n}`,pageUrl: `https://shop.test/checkout/${n}`,title: `Step ${n}`,...patch});
    const flowInput = (patch: Partial<CreateFlow> = {}): CreateFlow => ({idempotencyKey: crypto.randomUUID(),name: 'Checkout 汉字',description: 'Cart to receipt',steps: [step(1),step(2),step(3)],...patch});
    const thread = (patch: Partial<Create> = {}): Create => ({idempotencyKey: crypto.randomUUID(),page: '/checkout/1',pageUrl: 'https://shop.test/checkout/1',anchor: {kind: 'page',selector: 'body',label: 'Page',quote: '',x: .5,y: .5},body: 'Looks off',...patch});
    beforeEach(async () => {f = await fixture(); caps = {flows: true,triage: true,journey: true}; actor = {id: 'host:ux/1',name: 'Robin'};});
    afterEach(async () => {await f.cleanup();});

    it('gates flows, flow threads, in-progress status and journeys on host capabilities',async () => {
      caps = {};
      await expect(store().createFlow(scope,flowInput(),signal())).rejects.toMatchObject({code: 'not_found'});
      await expect(store().listFlows(scope,{},signal())).rejects.toMatchObject({code: 'not_found'});
      await expect(store().create(scope,thread({flowId: 'x'}),signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store().list(scope,{flowId: 'x'},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store().list(scope,{status: 'in_progress'},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store().create(scope,thread({journey: [{page: '/a',action: 'navigate',at: new Date().toISOString()}]}),signal())).rejects.toMatchObject({code: 'validation'});
      const saved = await store().create(scope,thread(),signal());
      await expect(store().update(scope,saved.thread.id,{idempotencyKey: 'ip',expectedVersion: 1,status: 'in_progress'},signal())).rejects.toMatchObject({code: 'validation'});
    });

    it('creates ordered flows with a discussion thread, history, change events and idempotent retries',async () => {
      const s = store(), baseline = await s.changes(scope,undefined,signal()), input = flowInput();
      const created = await s.createFlow(scope,input,signal()), {flow} = created;
      expect(flow).toMatchObject({...scope,name: 'Checkout 汉字',description: 'Cart to receipt',status: 'open',version: 1,createdBy: actor});
      expect(flow.steps.map(item => item.title)).toEqual(['Step 1','Step 2','Step 3']); expect(new Set(flow.steps.map(item => item.id)).size).toBe(3);
      const discussion = created.threads.find(item => item.id === flow.threadId)!;
      expect(discussion).toMatchObject({flowId: flow.id,page: '/checkout/1',commentCount: 0,latestComment: null}); expect(discussion.flowStepId).toBeUndefined();
      const retried = await Promise.all([s.createFlow(scope,input,signal()),s.createFlow(scope,input,signal())]);
      expect(retried.map(item => item.flow.id)).toEqual([flow.id,flow.id]); expect((await s.listFlows(scope,{},signal())).items).toHaveLength(1);
      await expect(s.createFlow(scope,{...input,name: 'Different'},signal())).rejects.toMatchObject({code: 'conflict'});
      await expect(s.createFlow(scope,flowInput({steps: []}),signal())).rejects.toMatchObject({code: 'validation'});
      await expect(s.createFlow(scope,flowInput({steps: [step(1,{pageUrl: 'javascript:alert(1)'})]}),signal())).rejects.toMatchObject({code: 'validation'});
      const changes = await s.changes(scope,baseline.cursor,signal());
      expect(changes.items).toEqual([{threadId: flow.threadId,kind: 'created',flowId: flow.id}]);
      const reply = await s.reply(scope,flow.threadId,{idempotencyKey: 'flow-reply',body: 'Step 2 is slow'},signal());
      expect(reply.thread.commentCount).toBe(1); expect(reply.history.items.map(item => item.action)).toEqual(['flow.created','replied']);
      expect((await s.listFlows(scope,{},signal())).items[0]).toEqual(flow);
      expect((await s.listFlows(other,{},signal())).items).toEqual([]); await expect(s.flow(other,flow.id,signal())).rejects.toMatchObject({code: 'not_found'});
    });

    it('reorders, edits and removes steps with optimistic versions and audited history',async () => {
      const s = store(), {flow} = await s.createFlow(scope,flowInput(),signal()), [a,b,c] = flow.steps, baseline = await s.changes(scope,undefined,signal());
      const linked = await s.create(scope,thread({body: 'Existing problem'}),signal());
      const updated = await s.updateFlow(scope,flow.id,{idempotencyKey: 'reorder',expectedVersion: 1,name: 'Checkout v2',steps: [{...c},{...a,title: 'Cart',threadId: linked.thread.id},step(4)]},signal());
      expect(updated.flow.version).toBe(2); expect(updated.flow.name).toBe('Checkout v2'); expect(updated.flow.description).toBe('Cart to receipt');
      expect(updated.flow.steps.map(item => item.id).slice(0,2)).toEqual([c.id,a.id]); expect(updated.flow.steps[1]).toMatchObject({title: 'Cart',threadId: linked.thread.id});
      expect(updated.flow.steps.some(item => item.id === b.id)).toBe(false); expect(updated.threads.map(item => item.id)).toContain(linked.thread.id);
      await expect(s.updateFlow(scope,flow.id,{idempotencyKey: 'stale',expectedVersion: 1,name: 'Stale'},signal())).rejects.toMatchObject({code: 'conflict'});
      await expect(s.updateFlow(scope,flow.id,{idempotencyKey: 'forged',expectedVersion: 2,steps: [{...step(1),id: 'not-a-step'}]},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(s.updateFlow(scope,flow.id,{idempotencyKey: 'dupe',expectedVersion: 2,steps: [{...c},{...c}]},signal())).rejects.toMatchObject({code: 'validation'});
      const foreign = await s.create(other,thread(),signal());
      await expect(s.updateFlow(scope,flow.id,{idempotencyKey: 'cross',expectedVersion: 2,steps: [{...step(1),threadId: foreign.thread.id}]},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(s.updateFlow(scope,flow.id,{idempotencyKey: 'empty',expectedVersion: 2},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(s.updateFlow(scope,flow.id,{idempotencyKey: 'shot',expectedVersion: 2,steps: [{...step(1),attachmentId: 'missing'}]},signal())).rejects.toMatchObject({code: 'validation'});
      const again = await s.updateFlow(scope,flow.id,{idempotencyKey: 'reorder',expectedVersion: 1,name: 'Checkout v2',steps: [{...c},{...a,title: 'Cart',threadId: linked.thread.id},step(4)]},signal());
      expect(again.flow).toEqual(updated.flow);
      const history = await s.detail(scope,flow.threadId,{},signal());
      expect(history.history.items.map(item => item.action)).toEqual(['flow.created','flow.updated']);
      expect(history.history.items[1].data).toMatchObject({flowId: flow.id,before: {name: 'Checkout 汉字',steps: [a.id,b.id,c.id]},after: {name: 'Checkout v2'}});
      expect((await s.changes(scope,baseline.cursor,signal())).items).toEqual([{threadId: linked.thread.id,kind: 'created'},{threadId: flow.threadId,kind: 'updated',flowId: flow.id}]);
      await expect(s.updateFlow(scope,'missing',{idempotencyKey: 'missing',expectedVersion: 1,name: 'x'},signal())).rejects.toMatchObject({code: 'not_found'});
    });

    it('attaches threads to flow steps and filters lists by flow',async () => {
      const s = store(), {flow} = await s.createFlow(scope,flowInput(),signal()), second = await s.createFlow(scope,flowInput({name: 'Signup'}),signal());
      const onStep = await s.create(scope,thread({flowId: flow.id,flowStepId: flow.steps[1].id,page: '/checkout/2',pageUrl: 'https://shop.test/checkout/2'}),signal());
      expect(onStep.thread).toMatchObject({flowId: flow.id,flowStepId: flow.steps[1].id});
      await s.create(scope,thread(),signal());
      await expect(s.create(scope,thread({flowId: flow.id,flowStepId: second.flow.steps[0].id}),signal())).rejects.toMatchObject({code: 'validation'});
      await expect(s.create(scope,thread({flowStepId: flow.steps[0].id}),signal())).rejects.toMatchObject({code: 'validation'});
      await expect(s.create(scope,thread({flowId: 'missing'}),signal())).rejects.toMatchObject({code: 'validation'});
      const listed = await s.list(scope,{flowId: flow.id},signal());
      expect(listed.items.map(item => item.id).sort()).toEqual([flow.threadId,onStep.thread.id].sort());
      expect((await s.list(scope,{flowId: flow.id,page: '/checkout/2'},signal())).items.map(item => item.id)).toEqual([onStep.thread.id]);
      expect((await s.list(scope,{},signal())).items).toHaveLength(4);
      const detail = await s.flow(scope,flow.id,signal());
      expect(detail.threads.map(item => item.id).sort()).toEqual([flow.threadId,onStep.thread.id].sort());
    });

    it('stores in_progress for triage readers and presents it as open to readers without triage',async () => {
      const s = store(), threads = [];
      for (let index = 0; index < 5; index++) threads.push((await s.create(scope,thread({body: `Issue ${index}`}),signal())).thread);
      for (const item of threads.slice(0,3)) await s.update(scope,item.id,{idempotencyKey: 'start-'+item.id,expectedVersion: 1,status: 'in_progress'},signal());
      await s.update(scope,threads[4].id,{idempotencyKey: 'done',expectedVersion: 1,status: 'resolved'},signal());
      const {flow} = await s.createFlow(scope,flowInput(),signal()); await s.updateFlow(scope,flow.id,{idempotencyKey: 'flow-start',expectedVersion: 1,status: 'in_progress'},signal());
      expect((await s.list(scope,{status: 'in_progress'},signal())).items.map(item => item.id).sort()).toEqual(threads.slice(0,3).map(item => item.id).sort());
      expect((await s.list(scope,{status: 'open'},signal())).items).toHaveLength(2); // threads[3] and the flow discussion
      expect((await s.listFlows(scope,{status: 'in_progress'},signal())).items.map(item => item.id)).toEqual([flow.id]);
      caps = {flows: true};
      const plain = store(), seen: string[] = []; let cursor: string | undefined;
      do {const page = await plain.list(scope,{status: 'open',limit: 2,cursor},signal()); for (const item of page.items) {expect(item.status).toBe('open'); seen.push(item.id);} cursor = page.nextCursor ?? undefined;} while (cursor);
      expect(seen.sort()).toEqual([...threads.slice(0,4).map(item => item.id),flow.threadId].sort());
      expect((await plain.detail(scope,threads[0].id,{},signal())).thread.status).toBe('open');
      expect((await plain.flow(scope,flow.id,signal())).flow.status).toBe('open');
      expect((await plain.listFlows(scope,{status: 'open'},signal())).items.map(item => item.status)).toEqual(['open']);
      const resolved = await plain.update(scope,threads[0].id,{idempotencyKey: 'resolve',expectedVersion: 2,status: 'resolved'},signal());
      expect(resolved.thread.status).toBe('resolved');
    });

    it('accepts bounded journey trails without query strings',async () => {
      const at = new Date().toISOString(), trail: JourneyStep[] = [{page: '/cart',action: 'navigate',at},{page: '/cart',action: 'click',label: 'Checkout',at},{page: '/checkout/1',action: 'navigate',at}];
      const saved = await store().create(scope,thread({journey: trail}),signal());
      expect(saved.thread.journey).toEqual(trail); expect((await store().detail(scope,saved.thread.id,{},signal())).thread.journey).toEqual(trail);
      await expect(store().create(scope,thread({journey: Array.from({length: 21},() => trail[0])}),signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store().create(scope,thread({journey: [{page: '/search?q=secret',action: 'navigate',at}]}),signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store().create(scope,thread({journey: [{page: '/a',action: 'type' as 'click',at}]}),signal())).rejects.toMatchObject({code: 'validation'});
    });

    it('exports flows as huddle.feedback.v3 and imports them into another scope with remapped links',async () => {
      const s = store(), {flow} = await s.createFlow(scope,flowInput(),signal());
      const onStep = await s.create(scope,thread({flowId: flow.id,flowStepId: flow.steps[0].id,journey: [{page: '/cart',action: 'navigate',at: new Date().toISOString()}]}),signal());
      await s.updateFlow(scope,flow.id,{idempotencyKey: 'link',expectedVersion: 1,steps: flow.steps.map((item,index) => index === 2 ? {...item,threadId: onStep.thread.id} : item)},signal());
      const file = await snapshot(s,scope.workspace,[scope.environment],signal());
      expect(file.schema).toBe('huddle.feedback.v3'); expect(file.counts.flows).toBe(1); expect(file.flows![0]).toMatchObject({id: flow.id,version: 2});
      const filtered = await s.export({workspace: scope.workspace,environments: [scope.environment],page: '/checkout/1'},'json',signal()); let text = '';
      for await (const chunk of filtered.chunks) text += new TextDecoder().decode(chunk);
      const partial = JSON.parse(text); expect(partial.schema).toBe('huddle.feedback.v2'); expect(partial.flows).toBeUndefined(); expect(partial.threads.every((item: {flowId?: string}) => item.flowId === undefined)).toBe(true);
      const markdown = await s.export({workspace: scope.workspace,environments: [scope.environment]},'markdown',signal()); let md = '';
      for await (const chunk of markdown.chunks) md += new TextDecoder().decode(chunk);
      expect(md).toContain('## Flow: Checkout 汉字'); expect(md).toContain('1 flows');
      const target = {workspace: 'imported',environment: 'preview'}, upload = await s.stageImport(target,uploadBytes(file),signal());
      const preview = await s.previewImport(target,{...upload,mapping: emptyMapping()},signal()); expect(preview.counts).toEqual(file.counts);
      const done = await finishImport(s,target,{previewId: preview.id,digest: preview.digest,idempotencyKey: 'flows'},signal());
      expect(done.state).toBe('complete'); expect(done.processed).toEqual(file.counts);
      const [imported] = (await s.listFlows(target,{},signal())).items;
      expect(imported.id).not.toBe(flow.id); expect(imported.provenance).toMatchObject({recordId: flow.id});
      const detail = await s.flow(target,imported.id,signal()), importedStep = detail.threads.find(item => item.flowStepId === flow.steps[0].id)!;
      expect(importedStep).toMatchObject({flowId: imported.id,journey: onStep.thread.journey}); expect(imported.steps[2].threadId).toBe(importedStep.id);
      expect((await s.list(target,{flowId: imported.id},signal())).items).toHaveLength(2);
      const roundTrip = await snapshot(s,target.workspace,[target.environment],signal()); expect(roundTrip.flows).toHaveLength(1);
    });
  });
}
