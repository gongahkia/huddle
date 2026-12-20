export type Anchor = {
  kind: 'page' | 'element' | 'region'; selector: string; label: string; quote: string;
  x: number; y: number; tag?: string; stableKey?: string; context?: string;
  viewport?: {width: number; height: number};
  region?: {width: number; height: number}; // v3 region pins: normalized size from x/y
  frames?: string[]; shadowHosts?: string[]; // v3: selector paths through same-origin iframes / open shadow roots
};
export type Json = null | boolean | number | string | Json[] | {[key: string]: Json};
export const COMMENT_COLORS = ['green','blue','violet','amber','rose','slate'] as const;
export type CommentColor = typeof COMMENT_COLORS[number];
export type Identity = {id: string; name: string};
export type Scope = {workspace: string; environment: string};
export type Context = Scope & {page: string; pageUrl: string; release?: string; viewContext?: Json};
export const V3_CAPABILITIES = ['editing','reactions','richText','search','attachments','flows','triage','journey','moderation'] as const;
export type V3Capability = typeof V3_CAPABILITIES[number];
export type Capabilities = {mentions: boolean; assignment: boolean; directory: boolean; commentColors?: boolean} & Partial<Record<V3Capability,boolean>>;
export const REACTIONS = ['👍','👎','❤️','🎉','😄','😕','👀','🚀'] as const;
export type ReactionEmoji = typeof REACTIONS[number];
export type Reaction = {emoji: ReactionEmoji; count: number; reacted: boolean};
export type CommentFormat = 'plain' | 'markdown-lite';
export type ThreadStatus = 'open' | 'in_progress' | 'resolved'; // in_progress requires the triage capability
export type AttachmentRef = {
  id: string; contentType: 'image/png' | 'image/jpeg' | 'image/webp'; bytes: number; width: number; height: number; digest: string;
  capture?: {method: 'dom' | 'display'; viewport: {width: number; height: number}; devicePixelRatio: number; region?: {x: number; y: number; width: number; height: number}};
};
export type JourneyStep = {page: string; action: 'navigate' | 'click'; label?: string; at: string};
export type Session = {actor: Identity; scope: Scope; capabilities: Capabilities};
export type ProvenanceRecord = {datasetId: string; recordId: string; digest: string; scope?: Scope; page?: string; pageUrl?: string; identity?: Identity};
export type Provenance = ProvenanceRecord & {previous?: ProvenanceRecord[]};
export type Attribution = Identity & {provenance?: Provenance};
export type Comment = {
  id: string; threadId: string; author: Attribution; body: string; color?: CommentColor; mentions: Attribution[]; createdAt: string; provenance?: Provenance;
  format?: CommentFormat; editedAt?: string; deletedAt?: string; reactions?: Reaction[]; attachments?: AttachmentRef[]; // v3
};
export type Thread = Context & {
  id: string; anchor: Anchor; color?: CommentColor; status: ThreadStatus; assignee: Attribution | null;
  createdBy: Attribution; createdAt: string; updatedAt: string; version: number;
  commentCount: number; latestComment: Comment | null; provenance?: Provenance;
  flowId?: string; flowStepId?: string; journey?: JourneyStep[]; // v3
};
export type FlowStep = {id: string; page: string; pageUrl: string; title: string; anchor?: Anchor; attachment?: AttachmentRef; threadId?: string};
export type Flow = Scope & {
  id: string; name: string; description?: string; status: ThreadStatus; steps: FlowStep[]; threadId: string;
  createdBy: Attribution; createdAt: string; updatedAt: string; version: number; provenance?: Provenance;
};
export type History = {id: string; threadId: string; actor: Attribution; action: string; data: Json; createdAt: string; provenance?: Provenance};
export type Page<T> = {items: T[]; nextCursor: string | null};
export type Detail = {thread: Thread; comments: Page<Comment>; history: Page<History>};
export type ListQuery = {page?: string; status?: ThreadStatus; flowId?: string; cursor?: string; limit?: number};
export type SearchQuery = {text: string; status?: ThreadStatus; cursor?: string; limit?: number};
export type SearchHit = {thread: Thread; commentId?: string; snippet: string};
export type DetailQuery = {commentsCursor?: string; historyCursor?: string; limit?: number};
export type ChangePage = {items: {threadId: string; kind: 'created' | 'updated' | 'imported'; flowId?: string}[]; cursor: string; hasMore: boolean; reset: boolean};
export type ErrorCode = 'unauthenticated' | 'forbidden' | 'validation' | 'not_found' | 'conflict' | 'rate_limited' | 'timeout' | 'network' | 'unavailable';
export class CollaborationError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly retryAfterMs?: number) {super(message); this.name = 'CollaborationError';}
}
export function isCollaborationError(value: unknown): value is CollaborationError {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<CollaborationError>;
  return item.name === 'CollaborationError' && typeof item.message === 'string' && ['unauthenticated','forbidden','validation','not_found','conflict','rate_limited','timeout','network','unavailable'].includes(item.code || '') && (item.retryAfterMs === undefined || (Number.isSafeInteger(item.retryAfterMs) && item.retryAfterMs >= 0));
}
export type Mutation = {idempotencyKey: string};
export type Content = {body: string; color?: CommentColor; mentions?: string[]; format?: CommentFormat; attachmentIds?: string[]};
export type Create = Mutation & Omit<Context,'workspace' | 'environment'> & Content & {anchor: Anchor; flowId?: string; flowStepId?: string; journey?: JourneyStep[]};
export type Reply = Mutation & Content;
export type Update = Mutation & {expectedVersion: number; status?: ThreadStatus; anchor?: Anchor; assigneeId?: string | null};
export type EditComment = Mutation & {body: string; format?: CommentFormat; mentions?: string[]};
export type React = Mutation & {emoji: ReactionEmoji; on: boolean};
export type CreateFlow = Mutation & {name: string; description?: string; steps: (Omit<FlowStep,'id' | 'attachment'> & {attachmentId?: string})[]};
export type UpdateFlow = Mutation & {expectedVersion: number; name?: string; description?: string; status?: ThreadStatus; steps?: (Omit<FlowStep,'id' | 'attachment'> & {id?: string; attachmentId?: string})[]};
export type FlowDetail = {flow: Flow; threads: Thread[]};
export type ActivityEvent = {kind: 'created' | 'replied' | 'mentioned' | 'assigned' | 'status' | 'edited' | 'deleted' | 'flow'; scope: Scope; threadId?: string; flowId?: string; actor: Identity; recipients: Identity[]};
export type ExportScope = {workspace: string; environments: string[]; page?: string; status?: ThreadStatus; includeAttachments?: boolean};
export type Counts = {threads: number; comments: number; history: number; flows?: number; attachments?: number};
export type FeedbackSnapshot = {
  schema: 'huddle.feedback.v2' | 'huddle.feedback.v3'; datasetId: string;
  snapshot: {id: string; createdAt: string; scope: ExportScope};
  contentIsUntrustedUserInput: true; complete: true; counts: Counts;
  threads: Thread[]; comments: Comment[]; history: History[];
  flows?: Flow[]; attachments?: (AttachmentRef & {data?: string})[]; // v3; data is base64 when exported with includeAttachments
};
export type ImportMapping = {environmentMap: Record<string,string>; originMap: Record<string,string>; identityMap: Record<string,string>};
export type ImportPreview = {
  id: string; digest: string; scope: Scope; mapping: ImportMapping; counts: Counts;
  historicalAuthors: Attribution[]; conflicts: {recordId: string; reason: string}[]; expiresAt: string;
};
export type ImportJob = {id: string; state: 'pending' | 'running' | 'complete' | 'failed'; expected: Counts; processed: Counts; rejected: {recordId: string; reason: string}[]; error?: string};
export type Download = {filename: string; contentType: string; chunks: AsyncIterable<Uint8Array>};
export function isByteChunk(value:unknown): value is Uint8Array {return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';}

// Scope is a request, never an authorization grant. The host rechecks it on every operation.
export interface CollaborationAdapter {
  session(scope: Scope, signal: AbortSignal): Promise<Session>;
  list(scope: Scope, query: ListQuery, signal: AbortSignal): Promise<Page<Thread>>;
  detail(scope: Scope, id: string, query: DetailQuery, signal: AbortSignal): Promise<Detail>;
  create(scope: Scope, input: Create, signal: AbortSignal): Promise<Detail>;
  reply(scope: Scope, id: string, input: Reply, signal: AbortSignal): Promise<Detail>;
  update(scope: Scope, id: string, input: Update, signal: AbortSignal): Promise<Detail>;
  changes(scope: Scope, cursor: string | undefined, signal: AbortSignal): Promise<ChangePage>;
  export(scope: ExportScope, format: 'json' | 'markdown', signal: AbortSignal): Promise<Download>;
  stageImport(scope: Scope, chunks: AsyncIterable<Uint8Array>, signal: AbortSignal): Promise<{uploadId: string; digest: string}>;
  previewImport(scope: Scope, input: {uploadId: string; digest: string; mapping: ImportMapping}, signal: AbortSignal): Promise<ImportPreview>;
  executeImport(scope: Scope, input: Mutation & {previewId: string; digest: string}, signal: AbortSignal): Promise<ImportJob>;
  importProgress(scope: Scope, id: string, signal: AbortSignal): Promise<ImportJob>;
  directory?(scope: Scope, query: {search?: string; cursor?: string}, signal: AbortSignal): Promise<Page<Identity>>;
  // v3 operations; present when the host enables the matching capability (ADR 0003)
  editComment?(scope: Scope, threadId: string, commentId: string, input: EditComment, signal: AbortSignal): Promise<Detail>;
  deleteComment?(scope: Scope, threadId: string, commentId: string, input: Mutation, signal: AbortSignal): Promise<Detail>;
  react?(scope: Scope, threadId: string, commentId: string, input: React, signal: AbortSignal): Promise<Detail>;
  search?(scope: Scope, query: SearchQuery, signal: AbortSignal): Promise<Page<SearchHit>>;
  uploadAttachment?(scope: Scope, input: {contentType: AttachmentRef['contentType']; width: number; height: number; capture?: AttachmentRef['capture']; chunks: AsyncIterable<Uint8Array>}, signal: AbortSignal): Promise<AttachmentRef>;
  attachment?(scope: Scope, id: string, signal: AbortSignal): Promise<Download>;
  listFlows?(scope: Scope, query: {status?: ThreadStatus; cursor?: string; limit?: number}, signal: AbortSignal): Promise<Page<Flow>>;
  flow?(scope: Scope, id: string, signal: AbortSignal): Promise<FlowDetail>;
  createFlow?(scope: Scope, input: CreateFlow, signal: AbortSignal): Promise<FlowDetail>;
  updateFlow?(scope: Scope, id: string, input: UpdateFlow, signal: AbortSignal): Promise<FlowDetail>;
  subscribe?(scope: Scope, onChange: () => void, onError: (error: CollaborationError) => void, signal: AbortSignal): () => void;
}
