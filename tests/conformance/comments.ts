import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {CollaborationError,type ActivityEvent,type Capabilities,type Create,type Identity,type Scope} from '../../packages/shared/src/collaboration';
import {parseFeedbackSnapshot} from '../../packages/shared/src/portable';
import {ReviewStore,type StoreOptions} from '../../packages/host/src/store';
import type {StorageFixture} from './storage';
import {downloadText} from './exports';

// ADR 0003 part A: editing, deletion, reactions, rich text, search and activity hooks on every backend
export function commentConformance(name: string,fixture: () => Promise<StorageFixture>) {
  describe(`${name} v3 comment operations`,() => {
    let f: StorageFixture;
    const scope: Scope = {workspace: 'host:team/一',environment: 'preview'}, other = {...scope,environment: 'production'};
    const alex: Identity = {id: 'host:user/42',name: 'Alex'}, morgan: Identity = {id: 'host:user/99',name: 'Morgan'}, signal = () => new AbortController().signal;
    const all: Partial<Capabilities> = {editing: true,reactions: true,richText: true,search: true};
    const as = (actor: Identity,extra: Partial<Capabilities> = all,options: StoreOptions = {}) => new ReviewStore(f.backend,async selected => {if (selected.workspace === 'denied') throw new CollaborationError('forbidden','Denied'); return {actor,capabilities: {mentions: false,assignment: false,directory: false,...extra}};},undefined,options);
    const input = (patch: Partial<Create> = {}): Create => ({idempotencyKey: crypto.randomUUID(),page: '/review',pageUrl: 'https://example.test/review',anchor: {kind: 'page',selector: 'body',label: 'Checkout page',quote: '',x: .5,y: .5},body: 'Original body',...patch});
    beforeEach(async () => {f = await fixture();});
    afterEach(async () => {vi.restoreAllMocks(); await f.cleanup();});
    it('lets only the author (or a moderator) edit, records prior content and keeps summaries current',async () => {
      const store = as(alex), saved = await store.create(scope,input(),signal()), comment = saved.comments.items[0], baseline = await store.changes(scope,undefined,signal());
      const request = {idempotencyKey: 'edit-1',body: '**Updated** body',format: 'markdown-lite' as const};
      const edited = await store.editComment(scope,saved.thread.id,comment.id,request,signal());
      expect(edited.comments.items[0]).toMatchObject({id: comment.id,body: '**Updated** body',format: 'markdown-lite',createdAt: comment.createdAt}); expect(edited.comments.items[0].editedAt).toBeDefined();
      expect(edited.thread.version).toBe(2); expect(edited.thread.latestComment).toMatchObject({id: comment.id,body: '**Updated** body'});
      expect(edited.history.items.find(item => item.action === 'comment.edited')?.data).toEqual({commentId: comment.id,before: {body: 'Original body',format: 'plain',mentions: []}});
      expect((await store.changes(scope,baseline.cursor,signal())).items).toEqual([{threadId: saved.thread.id,kind: 'updated'}]);
      expect((await store.editComment(scope,saved.thread.id,comment.id,request,signal())).thread.version).toBe(2); // idempotent replay
      await expect(store.editComment(scope,saved.thread.id,comment.id,{...request,body: 'Different'},signal())).rejects.toMatchObject({code: 'conflict'});
      await expect(as(morgan).editComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'peer',body: 'Hijack'},signal())).rejects.toMatchObject({code: 'forbidden'});
      const moderated = await as(morgan,{...all,moderation: true}).editComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'mod',body: 'Moderated'},signal());
      expect(moderated.comments.items[0]).toMatchObject({body: 'Moderated',author: alex}); expect(moderated.comments.items[0].format).toBeUndefined();
      await expect(as(alex,{}).editComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'off',body: 'No'},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(as(alex,{editing: true}).editComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'rich',body: 'No',format: 'markdown-lite'},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store.editComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'blank',body: '   '},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store.editComment(other,saved.thread.id,comment.id,{idempotencyKey: 'scope',body: 'Other'},signal())).rejects.toMatchObject({code: 'not_found'});
      await expect(store.editComment(scope,saved.thread.id,'missing',{idempotencyKey: 'missing',body: 'Missing'},signal())).rejects.toMatchObject({code: 'not_found'});
    });
    it('stores markdown-lite on create and reply only when the host enables rich text',async () => {
      const saved = await as(alex).create(scope,input({body: '- item',format: 'markdown-lite'}),signal()); expect(saved.comments.items[0].format).toBe('markdown-lite');
      const reply = await as(alex).reply(scope,saved.thread.id,{idempotencyKey: 'plain',body: 'plain reply',format: 'plain'},signal()); const plain = reply.comments.items.find(item => item.body === 'plain reply'); expect(plain).toBeDefined(); expect(plain!.format).toBeUndefined(); // not by position: both can share a millisecond
      await expect(as(alex,{}).create(scope,input({format: 'markdown-lite'}),signal())).rejects.toMatchObject({code: 'validation'});
    });
    it('deletes as an auditable tombstone that exports and cannot be changed again',async () => {
      const store = as(alex), saved = await store.create(scope,input({body: 'Secret typo'}),signal()), comment = saved.comments.items[0];
      await store.react(scope,saved.thread.id,comment.id,{idempotencyKey: 'r',emoji: '👍',on: true},signal());
      await expect(as(morgan).deleteComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'peer'},signal())).rejects.toMatchObject({code: 'forbidden'});
      const deleted = await store.deleteComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'delete'},signal()), tomb = deleted.comments.items[0];
      expect(tomb).toMatchObject({id: comment.id,body: '',mentions: []}); expect(tomb.deletedAt).toBeDefined(); expect(tomb.reactions).toBeUndefined();
      expect(deleted.thread).toMatchObject({commentCount: 1,latestComment: {id: comment.id,body: ''}});
      expect(deleted.history.items.find(item => item.action === 'comment.deleted')?.data).toMatchObject({commentId: comment.id,before: {body: 'Secret typo'}});
      for (const run of [() => store.editComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'again',body: 'Revive'},signal()),() => store.deleteComment(scope,saved.thread.id,comment.id,{idempotencyKey: 'twice'},signal()),() => store.react(scope,saved.thread.id,comment.id,{idempotencyKey: 'r2',emoji: '🎉',on: true},signal())]) await expect(run()).rejects.toMatchObject({code: 'not_found'});
      const reply = await store.reply(scope,saved.thread.id,{idempotencyKey: 'after',body: 'Still discussable'},signal()); expect(reply.thread.commentCount).toBe(2);
      const exported = parseFeedbackSnapshot(await downloadText(await store.export({workspace: scope.workspace,environments: [scope.environment]},'json',signal())));
      expect(exported.comments.find(item => item.id === comment.id)).toMatchObject({body: '',deletedAt: tomb.deletedAt}); expect(exported.comments.every(item => item.reactions === undefined)).toBe(true);
      const markdown = await downloadText(await store.export({workspace: scope.workspace,environments: [scope.environment]},'markdown',signal())); expect(markdown).toContain('Deleted: '); expect(markdown).not.toContain('Secret typo'); // prior text stays in the JSON history, not in a readable handoff
    });
    it('toggles one reaction per actor and emoji and aggregates them for the reader',async () => {
      const store = as(alex), peer = as(morgan), saved = await store.create(scope,input(),signal()), id = saved.comments.items[0].id;
      await store.react(scope,saved.thread.id,id,{idempotencyKey: 'a',emoji: '👍',on: true},signal());
      const both = await peer.react(scope,saved.thread.id,id,{idempotencyKey: 'b',emoji: '👍',on: true},signal()); expect(both.comments.items[0].reactions).toEqual([{emoji: '👍',count: 2,reacted: true}]);
      const version = both.thread.version, repeat = await peer.react(scope,saved.thread.id,id,{idempotencyKey: 'c',emoji: '👍',on: true},signal()); expect(repeat.thread.version).toBe(version); // already on: no change
      await peer.react(scope,saved.thread.id,id,{idempotencyKey: 'd',emoji: '🚀',on: true},signal()); await peer.react(scope,saved.thread.id,id,{idempotencyKey: 'e',emoji: '👍',on: false},signal());
      expect((await store.detail(scope,saved.thread.id,{},signal())).comments.items[0].reactions).toEqual([{emoji: '👍',count: 1,reacted: true},{emoji: '🚀',count: 1,reacted: false}]);
      expect((await peer.detail(scope,saved.thread.id,{},signal())).comments.items[0].reactions).toEqual([{emoji: '👍',count: 1,reacted: false},{emoji: '🚀',count: 1,reacted: true}]);
      await expect(store.react(scope,saved.thread.id,id,{idempotencyKey: 'x',emoji: '💩' as '👍',on: true},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(as(alex,{}).react(scope,saved.thread.id,id,{idempotencyKey: 'y',emoji: '👍',on: true},signal())).rejects.toMatchObject({code: 'validation'});
      const results = await Promise.all(Array.from({length: 6},() => store.react(scope,saved.thread.id,id,{idempotencyKey: 'same',emoji: '🎉',on: true},signal())));
      expect(new Set(results.map(item => item.comments.items[0].reactions?.find(entry => entry.emoji === '🎉')?.count))).toEqual(new Set([1]));
    });
    it('searches bodies and labels case-insensitively within the authorized scope with bound cursors',async () => {
      const store = as(alex);
      for (let index = 0; index < 5; index++) await store.create(scope,input({body: `Button CONTRAST issue ${index} ${'x'.repeat(index === 0 ? 900 : 0)}`}),signal());
      const label = await store.create(scope,input({body: 'Unrelated',anchor: {kind: 'page',selector: 'body',label: 'Contrast audit page',quote: '',x: .5,y: .5}}),signal());
      const gone = await store.create(scope,input({body: 'contrast removed later'}),signal()); await store.deleteComment(scope,gone.thread.id,gone.comments.items[0].id,{idempotencyKey: 'gone'},signal());
      await store.create(other,input({body: 'contrast in production'}),signal()); await store.create(scope,input({body: 'Nothing here'}),signal());
      const seen: string[] = []; let cursor: string | undefined, pages = 0;
      do {const page = await store.search(scope,{text: 'contrast',limit: 2,cursor},signal()); pages++; for (const hit of page.items) {seen.push(hit.thread.id); expect(hit.snippet.length).toBeLessThanOrEqual(170); expect(hit.snippet.toLowerCase()).toContain('contrast');} cursor = page.nextCursor ?? undefined;} while (cursor && pages < 10);
      expect(seen).toHaveLength(6); expect(new Set(seen).size).toBe(6); expect(seen).toContain(label.thread.id); expect(seen).not.toContain(gone.thread.id);
      const first = await store.search(scope,{text: 'contrast',limit: 2},signal());
      await expect(store.search(scope,{text: 'other',cursor: first.nextCursor!},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store.search(other,{text: 'contrast',cursor: first.nextCursor!},signal())).rejects.toMatchObject({code: 'validation'});
      expect((await store.search(scope,{text: 'contrast',status: 'resolved'},signal())).items).toHaveLength(0);
      expect((await store.search(scope,{text: '%_\'"; --'},signal())).items).toHaveLength(0);
      await expect(as(alex,{}).search(scope,{text: 'contrast'},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store.search({...scope,workspace: 'denied'},{text: 'contrast'},signal())).rejects.toMatchObject({code: 'forbidden'});
      await expect(store.search(scope,{text: '   '},signal())).rejects.toMatchObject({code: 'validation'});
    });
    it('reports activity after commit, never on replay or rollback, and never rolls back on hook failure',async () => {
      const events: ActivityEvent[] = [], failures: unknown[] = [];
      const store = as(alex,{...all,moderation: true},{onActivity: event => {events.push(event); if (event.kind === 'replied') throw new Error('Slack is down');},onActivityError: error => failures.push(error)});
      const saved = await store.create(scope,input(),signal()), id = saved.thread.id;
      await as(morgan).reply(scope,id,{idempotencyKey: 'morgan',body: 'From Morgan'},signal());
      const reply = await store.reply(scope,id,{idempotencyKey: 'reply',body: 'Reply'},signal()); await store.reply(scope,id,{idempotencyKey: 'reply',body: 'Reply'},signal());
      expect(reply.thread.commentCount).toBe(3); expect(failures).toHaveLength(1);
      const morganComment = reply.comments.items.find(item => item.author.id === morgan.id)!;
      await store.update(scope,id,{idempotencyKey: 'resolve',expectedVersion: reply.thread.version,status: 'resolved'},signal());
      await store.editComment(scope,id,morganComment.id,{idempotencyKey: 'edit',body: 'Moderated'},signal()); await store.deleteComment(scope,id,morganComment.id,{idempotencyKey: 'delete'},signal());
      const original = f.backend.transaction.bind(f.backend);
      vi.spyOn(f.backend,'transaction').mockImplementationOnce((selected,inner,run) => original(selected,inner,tx => run({...tx,put: async (collection,record,insert) => {if (collection === 'events') throw new Error('Injected'); return tx.put(collection,record,insert);}})));
      await expect(store.reply(scope,id,{idempotencyKey: 'rolled-back',body: 'Lost'},signal())).rejects.toBeDefined();
      expect(events.map(event => event.kind)).toEqual(['created','replied','status','edited','deleted']);
      expect(events.find(event => event.kind === 'edited')).toEqual({kind: 'edited',scope,threadId: id,actor: alex,recipients: [morgan]});
      expect(events.find(event => event.kind === 'status')?.recipients).toEqual([]); // the creator resolved their own thread
    });
  });
}
