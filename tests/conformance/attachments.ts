import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {ReviewStore,CollaborationError} from '../../packages/host/src/store';
import {parseFeedbackSnapshot} from '../../packages/shared/src/portable';
import type {Capabilities,Create,Download,Identity} from '../../packages/shared/src/collaboration';
import type {StorageFixture} from './storage';
import {downloadText} from './exports';
import {jpeg,noisyPng,png} from '../fixtures/images';

const bytesOf = async (download: Download) => {const parts: Uint8Array[] = []; for await (const part of download.chunks) parts.push(part); return new Uint8Array(Buffer.concat(parts));};
async function* chunks(bytes: Uint8Array,size = 7) {for (let offset = 0; offset < bytes.length; offset += size) yield bytes.slice(offset,offset + size);}
export function attachmentConformance(name: string,fixture: () => Promise<StorageFixture>) {
  describe(`${name} attachments (ADR 0003)`,() => {
    let f: StorageFixture, actor: Identity, capabilities: Capabilities, store: ReviewStore;
    const alex = {id: 'host:alex',name: 'Alex'}, morgan = {id: 'host:morgan',name: 'Morgan'}, scope = {workspace: 'team',environment: 'preview'}, other = {...scope,environment: 'production'}, signal = () => new AbortController().signal;
    const input = (patch: Partial<Create> = {}): Create => ({idempotencyKey: crypto.randomUUID(),page: '/review',pageUrl: 'https://example.test/review',anchor: {kind: 'page',selector: 'body',label: 'Page',quote: '',x: 0,y: 0},body: 'See screenshot',...patch});
    const image = png(40,30), upload = (bytes = image,meta: Partial<{contentType: 'image/png' | 'image/jpeg' | 'image/webp'; width: number; height: number}> = {},where = scope) => store.uploadAttachment(where,{contentType: 'image/png',width: 40,height: 30,capture: {method: 'dom',viewport: {width: 1280,height: 800},devicePixelRatio: 2,region: {x: .1,y: .2,width: .3,height: .4}},...meta,chunks: chunks(bytes)},signal());
    beforeEach(async () => {
      f = await fixture(); actor = alex; capabilities = {mentions: false,assignment: false,directory: false,attachments: true};
      store = new ReviewStore(f.backend,async selected => {if (selected.workspace !== 'team') throw new CollaborationError('forbidden','Denied'); return {actor,capabilities};},undefined,{attachments: {maxBytes: 64 * 1024,ttlMs: 60000}});
    });
    afterEach(async () => {vi.useRealTimers(); await f.cleanup();});
    it('stages verified uploads, references them from create/reply and serves them per scope',async () => {
      const ref = await upload();
      expect(ref).toMatchObject({contentType: 'image/png',bytes: image.byteLength,width: 40,height: 30,capture: {method: 'dom'}}); expect(ref.digest).toMatch(/^[a-f0-9]{64}$/);
      expect(await bytesOf(await store.attachment(scope,ref.id,signal()))).toEqual(image); // the uploader may preview a staged upload
      actor = morgan; await expect(store.attachment(scope,ref.id,signal())).rejects.toMatchObject({code: 'not_found'}); // others may not
      await expect(store.create(scope,input({attachmentIds: [ref.id]}),signal())).rejects.toMatchObject({code: 'validation'}); // nor claim it
      actor = alex; const saved = await store.create(scope,input({attachmentIds: [ref.id]}),signal());
      expect(saved.comments.items[0].attachments).toEqual([ref]); expect(saved.thread.latestComment?.attachments).toEqual([ref]);
      actor = morgan; const download = await store.attachment(scope,ref.id,signal()); expect(download.contentType).toBe('image/png'); expect(await bytesOf(download)).toEqual(image);
      await expect(store.attachment(other,ref.id,signal())).rejects.toMatchObject({code: 'not_found'});
      await expect(store.create(scope,input({attachmentIds: [ref.id]}),signal())).rejects.toMatchObject({code: 'validation'}); // already referenced
      const second = await upload(jpeg(640,480),{contentType: 'image/jpeg',width: 640,height: 480}), reply = await store.reply(scope,saved.thread.id,{idempotencyKey: 'with-shot',body: 'Another view',attachmentIds: [second.id]},signal());
      expect(reply.comments.items.find(item => item.body === 'Another view')?.attachments?.[0]).toMatchObject({id: second.id,contentType: 'image/jpeg'});
      expect((await store.reply(scope,saved.thread.id,{idempotencyKey: 'with-shot',body: 'Another view',attachmentIds: [second.id]},signal())).thread.version).toBe(reply.thread.version); // idempotent replay
    });
    it('rejects disabled capability, spoofed types, mismatched dimensions, oversized and unknown uploads',async () => {
      capabilities = {...capabilities,attachments: false};
      await expect(upload()).rejects.toMatchObject({code: 'validation'}); await expect(store.create(scope,input({attachmentIds: ['x']}),signal())).rejects.toMatchObject({code: 'validation'});
      capabilities = {...capabilities,attachments: true};
      await expect(upload(new TextEncoder().encode('<svg onload="alert(1)"></svg>'))).rejects.toMatchObject({code: 'validation'});
      await expect(upload(image,{contentType: 'image/jpeg'})).rejects.toMatchObject({code: 'validation'});
      await expect(upload(image,{width: 41})).rejects.toMatchObject({code: 'validation'});
      await expect(upload(new Uint8Array(70 * 1024))).rejects.toMatchObject({code: 'validation',message: expect.stringContaining('65536')});
      await expect(store.uploadAttachment(scope,{contentType: 'image/gif' as never,width: 1,height: 1,chunks: chunks(image)},signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store.create(scope,input({attachmentIds: ['missing']}),signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store.attachment(scope,'missing',signal())).rejects.toMatchObject({code: 'not_found'});
    });
    it('expires unreferenced uploads and cleans them up without touching referenced attachments',async () => {
      const kept = await upload(), expired = await upload(png(2,2),{width: 2,height: 2}); await store.create(scope,input({attachmentIds: [kept.id]}),signal());
      vi.useFakeTimers({now: Date.now() + 120000,toFake: ['Date']});
      await expect(store.create(scope,input({attachmentIds: [expired.id]}),signal())).rejects.toMatchObject({code: 'validation'});
      await expect(store.attachment(scope,expired.id,signal())).rejects.toMatchObject({code: 'not_found'});
      expect(await store.cleanupAttachments(scope,signal())).toEqual({removed: 1}); expect(await store.cleanupAttachments(scope,signal())).toEqual({removed: 0});
      actor = morgan; expect(await bytesOf(await store.attachment(scope,kept.id,signal()))).toEqual(image);
    });
    it('exports references by default, embeds data on request as v3 and restores attachments on import',async () => {
      const ref = await upload(), saved = await store.create(scope,input({attachmentIds: [ref.id]}),signal()), selection = {workspace: 'team',environments: ['preview']};
      const plain = parseFeedbackSnapshot(await downloadText(await store.export(selection,'json',signal())));
      expect(plain.schema).toBe('huddle.feedback.v3'); expect(plain.counts.attachments).toBe(1); expect(plain.attachments).toEqual([ref]);
      const markdown = await downloadText(await store.export(selection,'markdown',signal())); expect(markdown).toContain('1 screenshot'); expect(markdown).toContain(`Screenshot \`${ref.id}\``);
      const full = await downloadText(await store.export({...selection,includeAttachments: true},'json',signal())), embedded = parseFeedbackSnapshot(full);
      expect(Buffer.from(embedded.attachments![0].data!,'base64')).toEqual(Buffer.from(image));
      // restore into another environment of the same dataset
      const staged = await store.stageImport(other,chunks(new TextEncoder().encode(full),65536),signal());
      const preview = await store.previewImport(other,{...staged,mapping: {environmentMap: {preview: 'production'},originMap: {},identityMap: {}}},signal());
      let job = await store.executeImport(other,{idempotencyKey: 'restore',previewId: preview.id,digest: preview.digest},signal());
      while (job.state === 'running' || job.state === 'pending') job = await store.executeImport(other,{idempotencyKey: 'restore',previewId: preview.id,digest: preview.digest},signal());
      expect(job.state).toBe('complete'); const restored = (await store.list(other,{},signal())).items[0];
      expect(restored.id).not.toBe(saved.thread.id); expect(restored.latestComment?.attachments).toEqual([ref]);
      expect(await bytesOf(await store.attachment(other,ref.id,signal()))).toEqual(image);
      const tampered = JSON.parse(full); tampered.attachments[0].data = Buffer.from(png(40,30,[9,9,9])).toString('base64');
      await expect(store.stageImport(other,chunks(new TextEncoder().encode(JSON.stringify(tampered)),65536),signal())).rejects.toMatchObject({code: 'validation'});
    });
    it('refuses embedded exports that exceed the transfer limit',async () => {
      const small = new ReviewStore(f.backend,async () => ({actor,capabilities}),undefined,{limits: {maxBytes: 1024},attachments: {maxBytes: 64 * 1024}});
      const big = await small.uploadAttachment(scope,{contentType: 'image/png',width: 48,height: 48,chunks: chunks(noisyPng(48,48),4096)},signal()); await small.create(scope,input({attachmentIds: [big.id]}),signal());
      expect(parseFeedbackSnapshot(await downloadText(await small.export({workspace: 'team',environments: ['preview']},'json',signal()))).attachments).toEqual([big]); // references stay within limits
      await expect(downloadText(await small.export({workspace: 'team',environments: ['preview'],includeAttachments: true},'json',signal()))).rejects.toMatchObject({code: 'validation'});
    });
  });
}
