import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {describe,expect,it,vi} from 'vitest';
vi.setConfig({testTimeout: 120000,hookTimeout: 60000}); // the git remote store spawns git per write; see docs/storage-options.md for measured latency
import {installS3,S3Backend,signV4,s3Transport} from '../packages/host/src/s3';
import {GitHubBackend,GitRemoteBackend,githubTransport,gitRemoteTransport,installGitHub,installGitRemote} from '../packages/host/src/git';
import {DocumentBackend,installDocument} from '../packages/host/src/document';
import {ReviewStore} from '../packages/host/src/store';
import type {Backend} from '../packages/host/src/backend';
import {storageConformance} from './conformance/storage';
import {exportConformance} from './conformance/exports';
import {importConformance} from './conformance/imports';
import {attachmentConformance} from './conformance/attachments';
import {fakeGitHub,fakeS3} from './fixtures/object-stores';
import {png} from './fixtures/images';

const secret = () => randomBytes(32).toString('hex');
const s3 = (fake = fakeS3(),key = 'huddle/feedback.json') => ({endpoint: 'http://127.0.0.1:9000',region: 'us-east-1',bucket: 'disposable-huddle',key,accessKeyId: 'test',secretAccessKey: 'test-secret',fetch: fake.fetch});
const github = (fake = fakeGitHub()) => ({owner: 'example',repo: 'site',token: 'test-token',apiUrl: 'http://127.0.0.1:1',fetch: fake.fetch});
async function bareRepo() { // task-owned disposable bare repository standing in for any git host
  const directory = await mkdtemp(join(tmpdir(),'huddle-git-remote-')), remote = join(directory,'remote.git'); execFileSync('git',['init','--bare','--quiet',remote]);
  return {directory,remote,cleanup: () => rm(directory,{recursive: true,force: true})};
}
const fixtures: [string,() => Promise<{backend: Backend; cleanup(): Promise<void>}>][] = [
  ['S3-compatible (simulated)',async () => {const options = {...s3(),cursorSecret: secret()}; await installS3(options); const backend = await S3Backend.open(options); return {backend,cleanup: () => backend.close()};}],
  ['GitHub git-data (simulated)',async () => {const options = {...github(),cursorSecret: secret()}; await installGitHub(options); const backend = await GitHubBackend.open(options); return {backend,cleanup: () => backend.close()};}],
  ['Git remote (real git, bare repository)',async () => {const repo = await bareRepo(), options = {remote: repo.remote,cacheDir: join(repo.directory,'cache.git'),cursorSecret: secret()}; await installGitRemote(options); const backend = await GitRemoteBackend.open(options); return {backend,async cleanup() {await backend.close(); await repo.cleanup();}};}],
];
for (const [name,fixture] of fixtures) {storageConformance(name,fixture); exportConformance(name,fixture); importConformance(name,fixture); attachmentConformance(name,fixture);}

const auth = async () => ({actor: {id: 'host:alex',name: 'Alex'},capabilities: {mentions: false,assignment: false,directory: false}});
const scope = {workspace: 'team',environment: 'preview'}, signal = () => new AbortController().signal;
const input = () => ({idempotencyKey: crypto.randomUUID(),page: '/',pageUrl: 'https://example.test/',anchor: {kind: 'page' as const,selector: 'body',label: 'Page',quote: '',x: 0,y: 0},body: 'Stored'});

describe('document stores',() => {
  it('keeps attachment bytes out of the feedback document as immutable content-addressed objects',async () => {
    const fake = fakeS3(), options = {...s3(fake),cursorSecret: secret()}; await installS3(options); const backend = await S3Backend.open(options), image = png(32,32);
    try {
      const store = new ReviewStore(backend,async () => ({actor: {id: 'host:alex',name: 'Alex'},capabilities: {mentions: false,assignment: false,directory: false,attachments: true}}));
      const ref = await store.uploadAttachment(scope,{contentType: 'image/png',width: 32,height: 32,chunks: (async function*() {yield image;})()},signal());
      await store.create(scope,{...input(),attachmentIds: [ref.id]},signal());
      const objects = [...fake.objects.keys()], blob = objects.find(key => key.endsWith(`/huddle/blobs/sha256/${ref.digest}`)); expect(blob).toBeDefined(); expect(fake.objects.get(blob!)!.body).toEqual(image);
      const document = new TextDecoder().decode(fake.objects.get(objects.find(key => key.endsWith('/huddle/feedback.json'))!)!.body); expect(document).toContain(ref.digest); expect(document).not.toContain(Buffer.from(image).toString('base64').slice(0,40));
      const etag = fake.objects.get(blob!)!.etag; await store.uploadAttachment(scope,{contentType: 'image/png',width: 32,height: 32,chunks: (async function*() {yield image;})()},signal()); expect(fake.objects.get(blob!)!.etag).toBe(etag); // never rewritten
      const plain = await DocumentBackend.openTransport({...s3Transport(s3(fake)),blobs: undefined},{cursorSecret: secret()}), bare = new ReviewStore(plain,async () => ({actor: {id: 'host:alex',name: 'Alex'},capabilities: {mentions: false,assignment: false,directory: false,attachments: true}}));
      await expect(bare.uploadAttachment(scope,{contentType: 'image/png',width: 32,height: 32,chunks: (async function*() {yield image;})()},signal())).rejects.toMatchObject({code: 'unavailable'}); await plain.close();
    } finally {await backend.close();}
  });
  it('signs S3 requests with the published AWS SigV4 GET Object example',() => {
    const headers = signV4({method: 'GET',url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),headers: {range: 'bytes=0-9'},body: new Uint8Array(),region: 'us-east-1',accessKeyId: 'AKIAIOSFODNN7EXAMPLE',secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',now: new Date('2013-05-24T00:00:00Z')});
    expect(headers.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });
  it('requires explicit installation, a host-held cursor secret, and keeps data across repeated setup',async () => {
    const fake = fakeS3(), options = {...s3(fake),cursorSecret: secret()};
    await expect(S3Backend.open(options)).rejects.toMatchObject({code: 'unavailable'}); await expect(S3Backend.open({...options,cursorSecret: 'short'})).rejects.toThrow('cursorSecret');
    await installS3(options); let backend = await S3Backend.open(options); const dataset = backend.datasetId, saved = await new ReviewStore(backend,auth).create(scope,input(),signal()); await backend.close();
    await installS3(options); backend = await S3Backend.open(options); expect(backend.datasetId).toBe(dataset); expect(backend.cursorSecret).toBe(options.cursorSecret);
    expect((await new ReviewStore(backend,auth).detail(scope,saved.thread.id,{},signal())).comments.items[0].body).toBe('Stored'); await backend.close();
    expect(new TextDecoder().decode([...fake.objects.values()][0].body)).not.toContain(options.cursorSecret); expect(fake.stats().unsigned).toBe(0);
  });
  it('refuses foreign documents instead of overwriting them',async () => {
    const fake = fakeS3(), transport = s3Transport(s3(fake)); await transport.write(new TextEncoder().encode('{"format":"other"}'),undefined,signal());
    await expect(installDocument(transport)).rejects.toThrow('Unsupported'); await expect(S3Backend.open({...s3(fake),cursorSecret: secret()})).rejects.toThrow('Unsupported');
  });
  for (const [name,make] of [
    ['S3',async () => {const fake = fakeS3(), base = s3(fake); await installS3(base); return {open: () => S3Backend.open({...base,cursorSecret: shared}),cleanup: async () => {}};}],
    ['GitHub',async () => {const fake = fakeGitHub(), base = github(fake); await installGitHub(base); return {open: () => GitHubBackend.open({...base,cursorSecret: shared}),cleanup: async () => {}};}],
    ['git remote',async () => {const repo = await bareRepo(); await installGitRemote({remote: repo.remote,cacheDir: join(repo.directory,'install.git')}); let n = 0; return {open: () => GitRemoteBackend.open({remote: repo.remote,cacheDir: join(repo.directory,`cache-${n++}.git`),cursorSecret: shared}),cleanup: repo.cleanup};}],
  ] as const) it(`serializes concurrent writers on separate ${name} backend instances without losing or duplicating feedback`,async () => {
    const env = await make(), a = await env.open(), b = await env.open();
    try {
      const first = new ReviewStore(a,auth), second = new ReviewStore(b,auth), retry = input();
      const same = await Promise.all([first.create(scope,retry,signal()),second.create(scope,retry,signal())]); expect(same[0].thread.id).toBe(same[1].thread.id);
      await Promise.all([...Array(4)].map((_,i) => (i % 2 ? first : second).create(scope,input(),signal())));
      expect((await first.list(scope,{},signal())).items).toHaveLength(5); expect((await second.list(scope,{},signal())).items).toHaveLength(5);
    } finally {await a.close(); await b.close(); await env.cleanup();}
  },60000);
  it('rejects writes beyond the document size bound without changing stored feedback',async () => {
    const fake = fakeS3(), options = {...s3(fake),cursorSecret: secret(),maxDocumentBytes: 4096}; await installS3(options); const backend = await S3Backend.open(options), store = new ReviewStore(backend,auth);
    try {await store.create(scope,input(),signal()); await expect(store.create(scope,{...input(),body: 'x'.repeat(3000)},signal())).rejects.toMatchObject({code: 'unavailable'}); expect((await store.list(scope,{},signal())).items).toHaveLength(1);}
    finally {await backend.close();}
  });
  it('validates locations and never prints remote credentials',() => {
    expect(() => githubTransport({...github(),branch: '../main'})).toThrow('branch'); expect(() => githubTransport({...github(),path: '.git/config'})).toThrow('path');
    expect(() => s3Transport({...s3(),endpoint: 'http://storage.example.com'})).toThrow('HTTPS'); expect(() => gitRemoteTransport({remote: '--upload-pack=x'})).toThrow('remote');
    expect(gitRemoteTransport({remote: 'https://user:token@git.example.com/site.git'}).description).not.toContain('token');
  });
  it('exposes the transport-neutral backend for custom stores',() => {expect(typeof DocumentBackend.openTransport).toBe('function');});
});
const shared = secret();
