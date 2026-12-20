import {randomUUID} from 'node:crypto';
import type {Scope} from '../../shared/src/collaboration';
import {CollaborationError,isCollaborationError} from '../../shared/src/collaboration';
import {assertRemovable,collections,scopedTransaction,type Backend,type BlobStore,type Collection,type RecordValue,type Scan,type Transaction} from './backend';
import {abortable} from './cancellation';

// One versioned JSON document holds the whole dataset; every write is a compare-and-swap on its version.
export type DocumentRead = {version: string; body: Uint8Array} | {version: string; unchanged: true} | undefined;
export interface DocumentTransport {
  readonly description: string;
  read(known: string | undefined,signal: AbortSignal): Promise<DocumentRead>; // undefined: no document; unchanged: known version is current
  write(body: Uint8Array,expected: string | undefined,signal: AbortSignal): Promise<string | 'conflict'>; // expected undefined: create only
  blobs?: BlobStore; // optional attachment extension: immutable content-addressed objects beside the document, never inside it
}
export type DocumentOptions = {cursorSecret: string; maxDocumentBytes?: number; maxAttempts?: number};
const format = 'huddle.document.v1', schemaVersion = '1';
type Rows = Record<string,Record<string,RecordValue>>; // scope key -> id -> record
type Dataset = {format: typeof format; schema: string; dataset: string; collections: Record<Collection,Rows>};
const scopeKey = (scope: Scope) => JSON.stringify([scope.workspace,scope.environment]);
const bytes = (value: string) => Buffer.from(value,'utf8');
const order = (a: {time: string; id: string},b: {time: string; id: string}) => Buffer.compare(bytes(a.time),bytes(b.time)) || Buffer.compare(bytes(a.id),bytes(b.id)); // byte order matches SQL BINARY collation
const encode = (value: Dataset) => new TextEncoder().encode(JSON.stringify(value));
function decode(body: Uint8Array): Dataset {
  let value: Dataset; try {value = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));} catch {throw new Error('Huddle feedback document is not valid JSON.');}
  if (value?.format !== format || value.schema !== schemaVersion || typeof value.dataset !== 'string' || typeof value.collections !== 'object') throw new Error('Unsupported or incomplete Huddle feedback document; run its documented upgrade explicitly.');
  for (const name of collections) value.collections[name] ??= {};
  return value;
}
const empty = (): Dataset => ({format,schema: schemaVersion,dataset: randomUUID(),collections: Object.fromEntries(collections.map(name => [name,{}])) as Dataset['collections']});
const fields = ['threadId','status','page','actorId'] as const;
const check = (name: Collection) => {if (!collections.includes(name)) throw new Error('Unknown feedback collection.');};

function view(base: Dataset,signal: AbortSignal,writes?: Map<string,RecordValue | null>): Transaction {
  const key = (collection: Collection,scope: Scope,id: string) => JSON.stringify([collection,scope.workspace,scope.environment,id]);
  const read = (collection: Collection,scope: Scope,id: string) => {const k = key(collection,scope,id); if (writes?.has(k)) return writes.get(k) ?? undefined; return base.collections[collection][scopeKey(scope)]?.[id];};
  const tx: Transaction = {
    async remove(collection,scope,id) {signal.throwIfAborted(); if (!writes) throw new CollaborationError('unavailable','Feedback snapshots are read-only.'); check(collection); await assertRemovable(tx,collection,scope,id); if (read(collection,scope,id)) writes.set(key(collection,scope,id),null);},
    async get<T>(collection: Collection,scope: Scope,id: string) {signal.throwIfAborted(); check(collection); const row = read(collection,scope,id); return row ? structuredClone(row) as RecordValue<T> : undefined;},
    async scan<T>(collection: Collection,scope: Scope,query: Scan) {
      signal.throwIfAborted(); check(collection); if (!Number.isSafeInteger(query.limit) || query.limit < 1 || query.limit > 101) throw new CollaborationError('validation','Invalid feedback page limit.');
      if (query.expiresBefore !== undefined && (!Number.isSafeInteger(query.expiresBefore) || query.expiresBefore < 0)) throw new CollaborationError('validation','Invalid transfer expiry cutoff.');
      const rows = new Map(Object.entries(base.collections[collection][scopeKey(scope)] ?? {}));
      if (writes) for (const [k,row] of writes) {const [c,w,e,id] = JSON.parse(k) as string[]; if (c === collection && w === scope.workspace && e === scope.environment) {if (row) rows.set(id,row); else rows.delete(id);}}
      const selected = [...rows.values()].filter(row => fields.every(field => query[field] === undefined || row[field] === query[field])
        && (!query.after || order(row,query.after) > 0) && (!query.before || order(row,query.before) < 0)
        && (query.expiresBefore === undefined || (row.expiresAt !== undefined && row.expiresAt <= query.expiresBefore)));
      selected.sort(query.direction === 'desc' ? (a,b) => order(b,a) : order); return selected.slice(0,query.limit).map(row => structuredClone(row) as RecordValue<T>);
    },
    async put(collection,record,insert) {
      signal.throwIfAborted(); if (!writes) throw new CollaborationError('unavailable','Feedback snapshots are read-only.'); check(collection);
      if (collection === 'blobs') throw new CollaborationError('unavailable','Attachment bytes are never stored inside the feedback document.');
      const exists = read(collection,record,record.id) !== undefined; if (insert === exists) throw new CollaborationError('conflict','Feedback changed during the transaction.');
      const row: RecordValue = {workspace: record.workspace,environment: record.environment,id: record.id,time: record.time,data: structuredClone(record.data)};
      for (const field of fields) if (record[field] !== undefined) row[field] = record[field]; if (record.expiresAt !== undefined) row.expiresAt = record.expiresAt;
      writes.set(key(collection,record,record.id),row);
    },
  };
  return tx;
}
function apply(base: Dataset,writes: Map<string,RecordValue | null>): Dataset {
  const next: Dataset = {...base,collections: {...base.collections}}; const copied = new Set<string>();
  for (const [k,row] of writes) {
    const [collection,workspace,environment,id] = JSON.parse(k) as [Collection,string,string,string], sk = scopeKey({workspace,environment}), ck = collection+'\u0000'+sk;
    if (!copied.has(ck)) {next.collections[collection] = {...next.collections[collection],[sk]: {...next.collections[collection][sk]}}; copied.add(ck);} // copy-on-write keeps cached snapshots immutable
    if (row) next.collections[collection][sk][id] = row; else delete next.collections[collection][sk][id];
  }
  return next;
}

async function load(transport: DocumentTransport,signal: AbortSignal) {const read = await transport.read(undefined,signal); if (!read || 'unchanged' in read) return undefined; return {version: read.version,data: decode(read.body)};}
// Installation is explicit: it creates the document only when absent and never overwrites existing feedback.
export async function installDocument(transport: DocumentTransport,signal: AbortSignal = new AbortController().signal) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await load(transport,signal)) return; // decode() rejects foreign or unknown versions
    if (await transport.write(encode(empty()),undefined,signal) !== 'conflict') return;
  }
  throw new Error(`Huddle feedback document at ${transport.description} changed repeatedly during installation.`);
}

export class DocumentBackend implements Backend {
  readonly datasetId: string; readonly cursorSecret: string; readonly blobs: BlobStore | null;
  private cache: {version: string; data: Dataset}; private tail: Promise<void> = Promise.resolve(); private closed = false;
  private lifetime = new AbortController(); private readers = new Set<Promise<unknown>>(); private closing?: Promise<void>;
  private readonly maxBytes: number; private readonly attempts: number;
  protected constructor(private transport: DocumentTransport,initial: {version: string; data: Dataset},options: DocumentOptions) {
    this.blobs = transport.blobs ?? null; this.cache = initial; this.datasetId = initial.data.dataset; this.cursorSecret = options.cursorSecret;
    this.maxBytes = options.maxDocumentBytes ?? 32 * 1024 * 1024; this.attempts = options.maxAttempts ?? 8;
  }
  // Opening verifies an installed document and never creates one.
  static async openTransport(transport: DocumentTransport,options: DocumentOptions): Promise<DocumentBackend> {
    if (typeof options.cursorSecret !== 'string' || !/^[0-9a-f]{64,}$/i.test(options.cursorSecret)) throw new Error('Supply cursorSecret as at least 32 random bytes in hex, from host configuration rather than the feedback document.');
    const initial = await load(transport,new AbortController().signal); if (!initial) throw new CollaborationError('unavailable',`Install the Huddle feedback document at ${transport.description} explicitly before opening it.`);
    return new DocumentBackend(transport,initial,options);
  }
  private async current(signal: AbortSignal) {
    const read = await this.transport.read(this.cache.version,signal); if (!read) throw new CollaborationError('unavailable','The Huddle feedback document is missing.');
    if (!('unchanged' in read)) {const data = decode(read.body); if (data.dataset !== this.datasetId) throw new CollaborationError('unavailable','The Huddle feedback document was replaced by a different dataset.'); this.cache = {version: read.version,data};}
    return this.cache;
  }
  private async serialized<T>(signal: AbortSignal,run: () => Promise<T>): Promise<T> {
    signal.throwIfAborted(); if (this.closed) throw new CollaborationError('unavailable','Feedback storage is closed.');
    const previous = this.tail; let release: () => void = () => {}; this.tail = new Promise(resolve => {release = resolve;}); let abort: () => void = () => {};
    try {
      await Promise.race([previous,new Promise<never>((_,reject) => {abort = () => reject(signal.reason); signal.addEventListener('abort',abort,{once:true}); if (signal.aborted) abort();})]);
      signal.throwIfAborted(); if (this.closed) throw new CollaborationError('unavailable','Feedback storage is closed.'); return await run();
    } finally {signal.removeEventListener('abort',abort); void previous.finally(release);}
  }
  async transaction<T>(scope: Scope,signal: AbortSignal,run: (tx: Transaction) => Promise<T>): Promise<T> {
    signal = AbortSignal.any([signal,this.lifetime.signal]);
    return this.serialized(signal,async () => {
      try {
        for (let attempt = 0; attempt < this.attempts; attempt++) { // other processes may write between read and compare-and-swap; rerun against the new version
          const base = await this.current(signal), writes = new Map<string,RecordValue | null>();
          const result = await abortable(() => run(scopedTransaction(view(base.data,signal,writes),scope)),signal); signal.throwIfAborted();
          if (!writes.size) return result;
          const next = apply(base.data,writes), body = encode(next);
          if (body.byteLength > this.maxBytes) throw new CollaborationError('unavailable',`The Huddle feedback document would exceed ${this.maxBytes} bytes; export and archive older feedback or use a database store.`);
          const version = await this.transport.write(body,base.version,signal);
          if (version !== 'conflict') {this.cache = {version,data: next}; return result;}
          await new Promise(resolve => setTimeout(resolve,Math.min(1000,25 * 2 ** attempt) * Math.random()));
        }
        throw new CollaborationError('unavailable','Feedback storage was too busy to complete this transaction.');
      } catch (value) {if (signal.aborted || isCollaborationError(value)) throw value; throw new CollaborationError('unavailable','Feedback storage could not complete this transaction.');}
    });
  }
  async snapshot<T>(signal: AbortSignal,run: (tx: Transaction) => Promise<T>): Promise<T> {
    signal = AbortSignal.any([signal,this.lifetime.signal]); signal.throwIfAborted(); if (this.closed) throw new CollaborationError('unavailable','Feedback storage is closed.');
    const work = (async () => {
      try {const base = await this.current(signal); return await abortable(() => run(view(base.data,signal)),signal);} // documents are immutable once read
      catch (value) {if (signal.aborted || isCollaborationError(value)) throw value; throw new CollaborationError('unavailable','Feedback snapshot could not be read.');}
    })();
    this.readers.add(work); try {return await work;} finally {this.readers.delete(work);}
  }
  async close() {
    if (this.closing) return this.closing; this.closed = true; this.lifetime.abort(new CollaborationError('unavailable','Feedback storage is closed.'));
    this.closing = (async () => {await this.tail; await Promise.allSettled([...this.readers]);})(); return this.closing;
  }
}
