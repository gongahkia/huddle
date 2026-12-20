import {CollaborationError,type Scope} from '../collaboration';
export const collections = ['scopes','threads','comments','history','events','requests','uploads','previews','jobs','provenance','flows','attachments','blobs','reactions'] as const; // flows..reactions: storage schema 2 (ADR 0003)
export const upgradableSchemas = ['1'] as const; // install upgrades these additively; open requires the current version
export type Collection = typeof collections[number];
export const temporaryCollections = ['uploads','previews','jobs'] as const;
export type TemporaryCollection = typeof temporaryCollections[number];
export type RemovableCollection = TemporaryCollection | 'comments' | 'history' | 'attachments' | 'blobs'; // attachments/blobs: expired staged uploads only
export type RecordValue<T = unknown> = Scope & {
  id: string; time: string; data: T;
  threadId?: string; status?: string; page?: string; actorId?: string; expiresAt?: number;
};
export type Scan = {
  threadId?: string; status?: string; page?: string; actorId?: string; expiresBefore?: number;
  after?: {time: string; id: string}; before?: {time: string; id: string};
  direction?: 'asc' | 'desc'; limit: number;
};
export interface Transaction {
  remove(collection: RemovableCollection,scope: Scope,id: string): Promise<void>;
  get<T>(collection: Collection,scope: Scope,id: string): Promise<RecordValue<T> | undefined>;
  scan<T>(collection: Collection,scope: Scope,query: Scan): Promise<RecordValue<T>[]>;
  put<T>(collection: Collection,record: RecordValue<T>,insert: boolean): Promise<void>;
}
// Content-addressed immutable objects kept outside the transactional dataset (document stores).
export interface BlobStore {
  put(digest: string,bytes: Uint8Array,contentType: string,signal: AbortSignal): Promise<void>; // idempotent; never overwrites different content
  get(digest: string,signal: AbortSignal): Promise<Uint8Array | undefined>;
}
export interface Backend {
  readonly datasetId: string;
  // undefined: attachment bytes are chunked into the transactional `blobs` collection; null: attachments are unavailable.
  readonly blobs?: BlobStore | null;
  readonly cursorSecret: string;
  // Write transactions serialize the scope clock before reading mutable records.
  transaction<T>(scope: Scope,signal: AbortSignal,run: (tx: Transaction) => Promise<T>): Promise<T>;
  // Snapshot reads must remain consistent for the entire callback, including all pages.
  // Run the callback once: it may stream output that cannot be replayed after failure.
  snapshot<T>(signal: AbortSignal,run: (tx: Transaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export function scopedTransaction(tx: Transaction,expected: Scope): Transaction {
  const check = (scope: Scope) => {if (scope.workspace !== expected.workspace || scope.environment !== expected.environment) throw new CollaborationError('forbidden','A feedback transaction cannot cross its authorized scope.');};
  return {
    remove(collection,scope,id) {check(scope); return tx.remove(collection,scope,id);},
    get<T>(collection: Collection,scope: Scope,id: string) {check(scope); return tx.get<T>(collection,scope,id);},
    scan<T>(collection: Collection,scope: Scope,query: Scan) {check(scope); return tx.scan<T>(collection,scope,query);},
    put(collection,record,insert) {check(record); return tx.put(collection,record,insert);},
  };
}

export async function assertRemovable(tx: Transaction,collection: Collection,scope: Scope,id: string) {
  if((temporaryCollections as readonly string[]).includes(collection)) return;
  if(collection === 'attachments' || collection === 'blobs') { // only expired, never-referenced uploads
    const row = collection === 'blobs' ? await tx.get('blobs',scope,id) : undefined, parent = await tx.get('attachments',scope,collection === 'blobs' ? row?.threadId ?? '' : id);
    if(collection === 'blobs' && !row) return;
    if(parent && (parent.status !== 'staged' || parent.expiresAt === undefined || parent.expiresAt > Date.now())) throw new CollaborationError('validation','Referenced attachments cannot be removed by cleanup.');
    return;
  }
  if(collection !== 'comments' && collection !== 'history') throw new CollaborationError('validation','Published feedback cannot be removed by transfer cleanup.');
  const row = await tx.get(collection,scope,id); if(!row) return;
  if(row.status !== 'importing' || row.expiresAt === undefined || row.expiresAt > Date.now() || !row.threadId || await tx.get('threads',scope,row.threadId)) throw new CollaborationError('validation','Published feedback cannot be removed by transfer cleanup.');
}
