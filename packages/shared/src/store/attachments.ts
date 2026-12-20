import {CollaborationError,isByteChunk,type AttachmentRef,type Download,type Identity,type Scope} from '../collaboration';
import {sniffImage} from '../image';
import {httpSchemas} from '../protocol';
import type {Backend,RecordValue,Transaction} from './backend';
import {abortable} from './cancellation';
import {concatBytes,decodeBytes,encodeBytes,type Runtime} from './runtime';
import {validate} from './validation';

// ADR 0003 attachments: staged upload -> reference from create/reply within the expiry window -> scoped download.
export type AttachmentOptions = {maxBytes?: number; ttlMs?: number};
export type UploadInput = {contentType: AttachmentRef['contentType']; width: number; height: number; capture?: AttachmentRef['capture']; chunks: AsyncIterable<Uint8Array>};
type Stored = {ref: AttachmentRef; chunks: number; external: boolean};
const CHUNK = 256 * 1024, chunkId = (id: string,index: number) => `${id}:${String(index).padStart(8,'0')}`;
const unavailable = () => new CollaborationError('not_found','This attachment is unavailable.');
export class Attachments {
  readonly maxBytes: number; readonly ttlMs: number;
  constructor(private backend: Backend,private runtime: Runtime,options: AttachmentOptions = {}) {
    this.maxBytes = options.maxBytes ?? 5 * 1024 * 1024; this.ttlMs = options.ttlMs ?? 86400000;
    if (!Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1024 || this.maxBytes > 64 * 1024 * 1024 || !Number.isSafeInteger(this.ttlMs) || this.ttlMs < 60000 || this.ttlMs > 30 * 86400000) throw new Error('Attachment limits must be 1 KiB–64 MiB and a 1 minute–30 day expiry.');
  }
  digest(bytes: Uint8Array) {const hash = this.runtime.hash(); hash.update(bytes); return hash.digest('hex');}
  private available() {if (this.backend.blobs === null) throw new CollaborationError('unavailable','This feedback store has no attachment storage configured.');}
  // Verifies bytes against a declared ref: type, dimensions, size and digest.
  verify(bytes: Uint8Array,declared: Pick<AttachmentRef,'contentType' | 'width' | 'height'> & {bytes?: number; digest?: string}) {
    const info = sniffImage(bytes);
    if (info.contentType !== declared.contentType || info.width !== declared.width || info.height !== declared.height || (declared.bytes !== undefined && declared.bytes !== bytes.byteLength) || (declared.digest !== undefined && declared.digest !== this.digest(bytes))) throw new CollaborationError('validation','The attachment does not match its declared image type, size, dimensions or digest.');
  }
  async upload(scope: Scope,actor: Identity,input: UploadInput,signal: AbortSignal): Promise<AttachmentRef> {
    this.available(); const meta = validate(httpSchemas.AttachmentUpload,{contentType: input.contentType,width: input.width,height: input.height,...(input.capture ? {capture: input.capture} : {})});
    const parts: Uint8Array[] = []; let size = 0; const iterator = input.chunks[Symbol.asyncIterator](); let ended = false;
    try {
      while (true) {
        const next = await abortable(() => iterator.next(),signal); if (next.done) {ended = true; break;}
        if (!isByteChunk(next.value)) throw new CollaborationError('validation','Attachment uploads must contain bytes.');
        size += next.value.byteLength; if (size > this.maxBytes) throw new CollaborationError('validation',`Attachments are limited to ${this.maxBytes} bytes.`); parts.push(next.value.slice());
      }
    } finally {if (!ended && iterator.return) void Promise.resolve().then(() => iterator.return!()).catch(() => {});}
    const bytes = concatBytes(parts); this.verify(bytes,meta);
    const ref: AttachmentRef = {id: this.runtime.uuid(),contentType: meta.contentType,bytes: size,width: meta.width,height: meta.height,digest: this.digest(bytes),...(meta.capture ? {capture: meta.capture} : {})};
    const expiresAt = Date.now() + this.ttlMs, external = !!this.backend.blobs;
    if (this.backend.blobs) await this.backend.blobs.put(ref.digest,bytes,ref.contentType,signal);
    await this.backend.transaction(scope,signal,async tx => {
      if (!external) await this.writeChunks(tx,scope,ref.id,bytes);
      await tx.put('attachments',{...scope,id: ref.id,time: new Date().toISOString(),actorId: actor.id,status: 'staged',expiresAt,data: {ref,chunks: external ? 0 : Math.ceil(size / CHUNK),external} satisfies Stored},true);
    });
    return ref;
  }
  private async writeChunks(tx: Transaction,scope: Scope,id: string,bytes: Uint8Array) {
    for (let index = 0; index * CHUNK < bytes.byteLength; index++) await tx.put('blobs',{...scope,id: chunkId(id,index),time: String(index).padStart(8,'0'),threadId: id,data: encodeBytes(bytes.subarray(index * CHUNK,(index + 1) * CHUNK))},true);
  }
  // Inside a create/reply transaction: claim the actor's unexpired staged uploads for one thread.
  async claim(tx: Transaction,scope: Scope,actor: Identity,threadId: string,ids: string[]): Promise<AttachmentRef[]> {
    if (!ids.length) return []; this.available();
    if (new Set(ids).size !== ids.length) throw new CollaborationError('validation','Attach each upload once.');
    const refs: AttachmentRef[] = [];
    for (const id of ids) {
      const row = await tx.get<Stored>('attachments',scope,id);
      if (!row || row.status !== 'staged' || row.actorId !== actor.id || row.expiresAt === undefined || row.expiresAt <= Date.now()) throw new CollaborationError('validation','An attachment is unavailable or expired. Capture it again before posting.');
      await tx.put('attachments',{...row,status: 'attached',threadId,expiresAt: undefined},false); refs.push(row.data.ref);
    }
    return refs;
  }
  async read(tx: Transaction,scope: Scope,row: RecordValue<Stored>,signal: AbortSignal): Promise<Uint8Array> {
    let bytes: Uint8Array | undefined;
    if (row.data.external) bytes = await this.backend.blobs?.get(row.data.ref.digest,signal);
    else {
      const parts: Uint8Array[] = []; let after: {time: string; id: string} | undefined;
      while (true) {const page = await tx.scan<string>('blobs',scope,{threadId: row.id,after,limit: 100}); for (const chunk of page) parts.push(decodeBytes(chunk.data)); if (page.length < 100) break; after = {time: page.at(-1)!.time,id: page.at(-1)!.id};}
      if (parts.length === row.data.chunks) bytes = concatBytes(parts);
    }
    if (!bytes || bytes.byteLength !== row.data.ref.bytes || this.digest(bytes) !== row.data.ref.digest) throw new CollaborationError('unavailable','Attachment bytes are missing or damaged in feedback storage.');
    return bytes;
  }
  // Staged uploads are visible only to their uploader; referenced attachments to every authorized reader of the scope.
  async download(scope: Scope,actor: Identity,id: string,signal: AbortSignal): Promise<Download> {
    this.available(); validate(httpSchemas.Attachment.shape.id,id);
    const {ref,bytes} = await this.backend.snapshot(signal,async tx => {
      const row = await tx.get<Stored>('attachments',scope,id);
      if (!row || (row.status !== 'attached' && (row.actorId !== actor.id || (row.expiresAt ?? 0) <= Date.now()))) throw unavailable();
      return {ref: row.data.ref,bytes: await this.read(tx,scope,row,signal)};
    });
    return {filename: `huddle-attachment-${ref.digest.slice(0,16)}.${ref.contentType.slice(6).replace('jpeg','jpg')}`,contentType: ref.contentType,chunks: (async function*() {yield bytes;})()};
  }
  // Removes expired, never-referenced uploads and their chunks; content-addressed external objects are left in place.
  async cleanup(scope: Scope,signal: AbortSignal,limit = 100): Promise<{removed: number}> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new CollaborationError('validation','Cleanup limit must be between 1 and 1000.');
    return this.backend.transaction(scope,signal,async tx => {
      let removed = 0;
      while (removed < limit) {
        const rows = await tx.scan<Stored>('attachments',scope,{status: 'staged',expiresBefore: Date.now(),limit: Math.min(100,limit - removed)}); if (!rows.length) break;
        for (const row of rows) {
          for (let page = await tx.scan('blobs',scope,{threadId: row.id,limit: 100}); page.length; page = await tx.scan('blobs',scope,{threadId: row.id,limit: 100})) for (const chunk of page) await tx.remove('blobs',scope,chunk.id);
          await tx.remove('attachments',scope,row.id); removed++;
        }
      }
      return {removed};
    });
  }
  // Import: restore a referenced attachment from exported bytes. Returns a rejection reason, or undefined when restored or already present.
  async restore(tx: Transaction,scope: Scope,threadId: string,ref: AttachmentRef,data: string | undefined,signal: AbortSignal): Promise<string | undefined> {
    const existing = await tx.get<Stored>('attachments',scope,ref.id);
    if (existing) return existing.data.ref.digest === ref.digest ? undefined : 'Attachment ID already belongs to different destination content.';
    if (data === undefined || this.backend.blobs === null) return; // reference only: bytes were not exported or cannot be stored here
    const bytes = decodeBytes(data); this.verify(bytes,ref);
    if (this.backend.blobs) await this.backend.blobs.put(ref.digest,bytes,ref.contentType,signal); else await this.writeChunks(tx,scope,ref.id,bytes);
    await tx.put('attachments',{...scope,id: ref.id,time: new Date().toISOString(),status: 'attached',threadId,data: {ref,chunks: this.backend.blobs ? 0 : Math.ceil(bytes.byteLength / CHUNK),external: !!this.backend.blobs} satisfies Stored},true);
  }
}
