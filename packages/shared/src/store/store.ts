import type { Runtime } from './runtime';
import * as z from "zod/mini";
import { CollaborationError, type Capabilities, type ChangePage, type Comment, type Create, type Detail, type DetailQuery, type History, type Identity, type ImportMapping, type ExportScope, type ListQuery, type Page, type Reply, type Scope, type Session, type Thread, type Update, type ActivityEvent, type EditComment, type Mutation, type React, type SearchHit, type SearchQuery, type V3Capability, type CommentFormat, REACTIONS } from '../collaboration';
import { announce, participants, recipients, snippet, tombstone, type ActivityOptions } from './activity';
import { httpSchemas } from '../protocol';
import type { Backend, Collection, RecordValue, Transaction } from './backend';
import { createValidation, identitySchema, listSchema, detailSchema, scopeSchema, validate } from './validation';
import { abortable } from './cancellation';
import { exportFeedback } from './export';
import { FeedbackImports, type TransferOptions } from './import';
import { Attachments, type UploadInput } from './attachments';
export type { TransferOptions } from './import';
export type { ActivityOptions } from './activity';
export type StoreOptions = TransferOptions & ActivityOptions;
export type { AttachmentOptions } from './attachments';
export type { Backend, Collection, TemporaryCollection, RemovableCollection, RecordValue, Scan, Transaction } from './backend';
export { COMMENT_COLORS, CollaborationError, isCollaborationError } from '../collaboration';
export type { CommentColor, Identity, Scope, Capabilities } from '../collaboration';
// issue once per host visitor session; display names are not authorization credentials.
export function createAnonymousIdentity(runtime: Runtime): Identity {
    const adjectives = ['Curious', 'Sunny', 'Kind', 'Brave', 'Quiet', 'Clever', 'Gentle', 'Merry', 'Calm', 'Bright', 'Happy', 'Swift', 'Witty', 'Cozy', 'Lively', 'Patient'];
    const animals = ['Otter', 'Panda', 'Robin', 'Fox', 'Koala', 'Badger', 'Heron', 'Dolphin', 'Finch', 'Rabbit', 'Owl', 'Lynx', 'Gecko', 'Penguin', 'Capybara', 'Turtle'];
    return { id: 'anonymous:' + runtime.uuid(), name: adjectives[runtime.randomInt(adjectives.length)] + ' ' + animals[runtime.randomInt(animals.length)] };
}
export type Authorization = {
    actor: Identity;
    capabilities: Capabilities;
};
export type Authorize = (scope: Scope, signal: AbortSignal) => Promise<Authorization>;
export type Directory = {
    lookup(scope: Scope, ids: string[], signal: AbortSignal): Promise<Identity[]>;
    list(scope: Scope, query: {
        search?: string;
        cursor?: string;
    }, signal: AbortSignal): Promise<Page<Identity>>;
};
type Access = Authorization & {
    scope: Scope;
};
type RequestRecord = {
    hash: string;
    threadId: string;
};
const edgeSchema = z.strictObject({ time: z.string().check(z.maxLength(100)), id: z.string().check(z.minLength(1)).check(z.maxLength(512)) });
const sequenceSchema = z.string().check(z.regex(/^\d{1,20}$/));
const timestamp = () => new Date().toISOString();
const idPair = z.tuple([z.string().check(z.minLength(1)).check(z.maxLength(512)), z.string().check(z.minLength(1)).check(z.maxLength(512))]);
const SEARCH_SCAN = 2000; // threads examined per search request
type Emit = (kind: ActivityEvent['kind'], threadId: string, recipients: Identity[]) => void;
type ReactionRecord = { commentId: string; emoji: string; on: boolean; updatedAt: string };
const formatOf = (format?: CommentFormat): { format?: CommentFormat } => format === 'markdown-lite' ? { format } : {}; // plain stays implicit for v2 readers
const threadRow = (thread: Thread): RecordValue<Thread> => ({ ...thread, time: new Date(thread.updatedAt).toISOString(), data: thread });
export class ReviewStore {
    private transfers: FeedbackImports;
    readonly attachments: Attachments;
    private readonly validation;
    private readonly activity: ActivityOptions;
    constructor(readonly backend: Backend, private authorize: Authorize, private members: Directory | undefined, options: StoreOptions = {}, private runtime: Runtime) {
        this.validation = createValidation(runtime);
        if ((options.onActivity !== undefined && typeof options.onActivity !== 'function') || (options.onActivityError !== undefined && typeof options.onActivityError !== 'function'))
            throw new Error('onActivity and onActivityError must be functions.');
        this.activity = { onActivity: options.onActivity, onActivityError: options.onActivityError };
        this.attachments = new Attachments(backend, runtime, options.attachments);
        this.transfers = new FeedbackImports(backend, (scope, signal) => this.access(scope, signal), members ? (scope, ids, signal) => members.lookup(scope, ids, signal) : undefined, (tx, scope, id) => this.event(tx, scope, id, 'imported'), options, runtime, this.attachments);
    }
    async access(scope: Scope, signal: AbortSignal): Promise<Access> {
        signal.throwIfAborted();
        validate(scopeSchema, scope);
        const result = await abortable(() => this.authorize(scope, signal), signal);
        signal.throwIfAborted();
        validate(identitySchema, result.actor);
        validate(httpSchemas.Session.shape.capabilities, result.capabilities);
        if ((result.capabilities.mentions || result.capabilities.assignment || result.capabilities.directory) && !this.members)
            throw new CollaborationError('unavailable', 'The host directory is not configured.');
        return { ...result, scope };
    }
    async session(scope: Scope, signal: AbortSignal): Promise<Session> { const access = await this.access(scope, signal); return { actor: access.actor, scope, capabilities: access.capabilities }; }
    private async identities(access: Access, ids: string[], signal: AbortSignal): Promise<Identity[]> {
        if (!ids.length)
            return [];
        const unique = [...new Set(ids)], found = await abortable(() => this.members!.lookup(access.scope, unique, signal), signal);
        if (found.length !== unique.length || new Set(found.map(item => item.id)).size !== unique.length || found.some(item => !unique.includes(item.id)))
            throw new CollaborationError('validation', 'Choose existing workspace members.');
        for (const item of found)
            validate(identitySchema, item);
        return found;
    }
    async export(scope: ExportScope, format: 'json' | 'markdown', signal: AbortSignal) { return exportFeedback(this.backend, (selected, inner) => this.access(selected, inner), scope, format, signal, this.transfers.timeoutMs, this.runtime, { attachments: this.attachments, maxBytes: this.transfers.limits.maxBytes }); }
    private async attaching(scope: Scope, signal: AbortSignal) { const access = await this.access(scope, signal); if (!access.capabilities.attachments) throw new CollaborationError('validation', 'Attachments are not supported by this host.'); return access; }
    async uploadAttachment(scope: Scope, input: UploadInput, signal: AbortSignal) { const access = await this.attaching(scope, signal); return this.attachments.upload(scope, access.actor, input, signal); }
    async attachment(scope: Scope, id: string, signal: AbortSignal) { const access = await this.attaching(scope, signal); return this.attachments.download(scope, access.actor, id, signal); }
    async cleanupAttachments(scope: Scope, signal: AbortSignal, limit?: number) { await this.access(scope, signal); return this.attachments.cleanup(scope, signal, limit); }
    async stageImport(scope: Scope, chunks: AsyncIterable<Uint8Array>, signal: AbortSignal) { return this.transfers.stage(scope, chunks, signal); }
    async previewImport(scope: Scope, input: {
        uploadId: string;
        digest: string;
        mapping: ImportMapping;
    }, signal: AbortSignal) { return this.transfers.preview(scope, input, signal); }
    async executeImport(scope: Scope, input: {
        previewId: string;
        digest: string;
        idempotencyKey: string;
    }, signal: AbortSignal) { return this.transfers.execute(scope, input, signal); }
    async importProgress(scope: Scope, id: string, signal: AbortSignal) { return this.transfers.progress(scope, id, signal); }
    async cleanupImports(scope: Scope, signal: AbortSignal, limit?: number) { return this.transfers.cleanup(scope, signal, limit); }
    async directory(scope: Scope, query: {
        search?: string;
        cursor?: string;
    }, signal: AbortSignal) {
        const access = await this.access(scope, signal);
        if (!access.capabilities.directory || !this.members)
            throw new CollaborationError('not_found', 'Member directory is unavailable.');
        validate(z.strictObject({ search: z.optional(z.string().check(z.maxLength(1000))), cursor: z.optional(z.string().check(z.maxLength(2048))) }), query);
        const result = validate(z.strictObject({ items: z.array(identitySchema).check(z.maxLength(100)), nextCursor: z.nullable(z.string().check(z.minLength(1)).check(z.maxLength(2048))) }), await abortable(() => this.members!.list(scope, query, signal), signal));
        if (new Set(result.items.map(item => item.id)).size !== result.items.length)
            throw new CollaborationError('validation', 'The host directory returned duplicate member IDs.');
        return result;
    }
    private async getThread(tx: Transaction, scope: Scope, id: string) {
        const row = await tx.get<Thread>('threads', scope, id);
        if (!row)
            throw new CollaborationError('not_found', 'Feedback thread is unavailable.');
        return row;
    }
    private binding(scope: Scope, kind: string, query: unknown) { return { scope, kind, query }; }
    async list(scope: Scope, input: ListQuery, signal: AbortSignal): Promise<Page<Thread>> {
        await this.access(scope, signal);
        const query = validate(listSchema, input), limit = query.limit ?? 50, binding = this.binding(scope, 'threads', { page: query.page, status: query.status });
        const before = query.cursor ? this.validation.decodeCursor(this.backend.cursorSecret, binding, query.cursor, edgeSchema) : undefined;
        return this.backend.snapshot(signal, async (tx) => {
            const rows = await tx.scan<Thread>('threads', scope, { page: query.page, status: query.status, before, direction: 'desc', limit: limit + 1 }), items = rows.slice(0, limit);
            const last = items.at(-1);
            return { items: items.map(item => item.data), nextCursor: rows.length > limit && last ? this.validation.encodeCursor(this.backend.cursorSecret, binding, { time: last.time, id: last.id }) : null };
        });
    }
    private async detailIn(tx: Transaction, scope: Scope, id: string, query: DetailQuery, actorId: string): Promise<Detail> {
        const thread = await this.getThread(tx, scope, id), limit = query.limit ?? 50;
        const page = async <T>(collection: Collection, cursor?: string): Promise<Page<T>> => {
            const binding = this.binding(scope, collection, { threadId: id }), after = cursor ? this.validation.decodeCursor(this.backend.cursorSecret, binding, cursor, edgeSchema) : undefined;
            const rows = await tx.scan<T>(collection, scope, { threadId: id, after, limit: limit + 1 }), items = rows.slice(0, limit), last = items.at(-1);
            return { items: items.map(item => item.data), nextCursor: rows.length > limit && last ? this.validation.encodeCursor(this.backend.cursorSecret, binding, { time: last.time, id: last.id }) : null };
        };
        const comments = await page<Comment>('comments', query.commentsCursor);
        return { thread: thread.data, comments: { ...comments, items: await this.withReactions(tx, scope, id, comments.items, actorId) }, history: await page<History>('history', query.historyCursor) };
    }
    // reactions are per-actor records (the source of truth), aggregated at read time with `reacted` for the reader
    private async withReactions(tx: Transaction, scope: Scope, threadId: string, comments: Comment[], actorId: string): Promise<Comment[]> {
        if (!comments.length) return comments;
        const totals = new Map<string, Map<string, { count: number; reacted: boolean }>>();
        let after: { time: string; id: string } | undefined;
        do {
            const rows = await tx.scan<ReactionRecord>('reactions', scope, { threadId, after, limit: 100 });
            for (const row of rows) if (row.data.on) {
                const byEmoji = totals.get(row.data.commentId) ?? new Map(), total = byEmoji.get(row.data.emoji) ?? { count: 0, reacted: false };
                total.count++; total.reacted ||= row.actorId === actorId; byEmoji.set(row.data.emoji, total); totals.set(row.data.commentId, byEmoji);
            }
            after = rows.length === 100 ? { time: rows[99].time, id: rows[99].id } : undefined;
        } while (after);
        return comments.map(comment => {
            const found = totals.get(comment.id); if (!found || comment.deletedAt) return comment;
            return { ...comment, reactions: REACTIONS.filter(emoji => found.has(emoji)).map(emoji => ({ emoji, ...found.get(emoji)! })) };
        });
    }
    async detail(scope: Scope, id: string, input: DetailQuery, signal: AbortSignal) {
        const access = await this.access(scope, signal);
        validate(z.string().check(z.minLength(1)).check(z.maxLength(512)), id);
        const query = validate(detailSchema, input);
        return this.backend.snapshot(signal, tx => this.detailIn(tx, scope, id, query, access.actor.id));
    }
    private async event(tx: Transaction, scope: Scope, threadId: string, kind: 'created' | 'updated' | 'imported') {
        const previous = await tx.get<{
            value: string;
        }>('scopes', scope, 'clock'), value = BigInt(previous?.data.value ?? '0') + 1n;
        if (value > 18446744073709551615n)
            throw new CollaborationError('unavailable', 'The feedback change cursor is exhausted.');
        await tx.put('scopes', { ...scope, id: 'clock', time: '', data: { value: String(value) } }, !previous);
        const id = String(value).padStart(20, '0');
        await tx.put('events', { ...scope, id, time: id, threadId, data: { threadId, kind } }, true);
    }
    private async audit(tx: Transaction, access: Access, id: string, action: string, data: History['data']) {
        const history: History = { id: this.runtime.uuid(), threadId: id, actor: access.actor, action, data, createdAt: timestamp() };
        await tx.put('history', { ...access.scope, id: history.id, time: history.createdAt, threadId: id, data: history }, true);
    }
    private async mutate(access: Access, operation: string, idempotencyKey: string, payload: unknown, signal: AbortSignal, run: (tx: Transaction, emit: Emit) => Promise<Thread>): Promise<Detail> {
        const key = this.validation.digest({ actor: access.actor.id, operation, idempotencyKey }), hash = this.validation.digest(payload);
        let events: ActivityEvent[] = [];
        const detail = await this.backend.transaction(access.scope, signal, async (tx) => {
            events = []; // backends may rerun a conflicted transaction
            const previous = await tx.get<RequestRecord>('requests', access.scope, key);
            if (previous) {
                if (previous.data.hash !== hash)
                    throw new CollaborationError('conflict', 'This request key was already used with different content.');
                return this.detailIn(tx, access.scope, previous.data.threadId, {}, access.actor.id);
            }
            const result = await run(tx, (kind, threadId, people) => events.push({ kind, scope: access.scope, threadId, actor: { id: access.actor.id, name: access.actor.name }, recipients: people }));
            await tx.put('requests', { ...access.scope, id: key, time: timestamp(), actorId: access.actor.id, data: { hash, threadId: result.id } }, true);
            return this.detailIn(tx, access.scope, result.id, {}, access.actor.id);
        });
        await announce(this.activity, events);
        return detail;
    }
    private validateContent(body: string, mentions: string[], access: Access, format?: CommentFormat, attachmentIds: string[] = []) {
        if (!body.trim())
            throw new CollaborationError('validation', 'Add a nonempty feedback comment.');
        if (format === 'markdown-lite' && !access.capabilities.richText)
            throw new CollaborationError('validation', 'Rich text is not supported by this host.');
        if (mentions.length && !access.capabilities.mentions)
            throw new CollaborationError('validation', 'Mentions are not supported by this host.');
        if (attachmentIds.length && !access.capabilities.attachments)
            throw new CollaborationError('validation', 'Attachments are not supported by this host.');
    }
    async create(scope: Scope, input: Create, signal: AbortSignal): Promise<Detail> {
        const access = await this.access(scope, signal), parsed = validate(httpSchemas.Create, input), mentions = parsed.mentions ?? [];
        if (parsed.viewContext !== undefined) {
            validate(z.json(), parsed.viewContext, 16);
            if (new TextEncoder().encode(JSON.stringify(parsed.viewContext)).byteLength > 8192)
                throw new CollaborationError('validation', 'View context exceeds 8 KiB.');
        }
        if (parsed.color !== undefined && !access.capabilities.commentColors)
            throw new CollaborationError('validation', 'Comment colors are not supported by this host.');
        this.validateContent(parsed.body, mentions, access, parsed.format, parsed.attachmentIds);
        const identities = await this.identities(access, mentions, signal);
        const url = new URL(parsed.pageUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
            throw new CollaborationError('validation', 'Choose a safe HTTP(S) page URL.');
        return this.mutate(access, 'create', parsed.idempotencyKey, parsed, signal, async (tx, emit) => {
            const now = timestamp(), id = this.runtime.uuid(), attachments = await this.attachments.claim(tx, scope, access.actor, id, parsed.attachmentIds ?? []), comment: Comment = { id: this.runtime.uuid(), threadId: id, author: access.actor, body: parsed.body, ...(parsed.color ? { color: parsed.color } : {}), ...formatOf(parsed.format), mentions: identities, createdAt: now, ...(attachments.length ? { attachments } : {}) };
            const thread: Thread = { ...scope, id, page: parsed.page, pageUrl: url.href, release: parsed.release, viewContext: parsed.viewContext, anchor: parsed.anchor, ...(parsed.color ? { color: parsed.color } : {}), status: 'open', assignee: null, createdBy: access.actor, createdAt: now, updatedAt: now, version: 1, commentCount: 1, latestComment: comment };
            await tx.put('threads', threadRow(thread), true);
            await tx.put('comments', { ...scope, id: comment.id, time: now, threadId: id, data: comment }, true);
            await this.audit(tx, access, id, 'created', {});
            await this.event(tx, scope, id, 'created');
            emit('created', id, []);
            if (identities.length) emit('mentioned', id, recipients(access.actor, ...identities));
            return thread;
        });
    }
    async reply(scope: Scope, id: string, input: Reply, signal: AbortSignal): Promise<Detail> {
        const access = await this.access(scope, signal), parsed = validate(httpSchemas.Reply, input), mentions = parsed.mentions ?? [];
        validate(z.string().check(z.minLength(1)).check(z.maxLength(512)), id);
        if (parsed.color !== undefined && !access.capabilities.commentColors)
            throw new CollaborationError('validation', 'Comment colors are not supported by this host.');
        this.validateContent(parsed.body, mentions, access, parsed.format, parsed.attachmentIds);
        const identities = await this.identities(access, mentions, signal);
        return this.mutate(access, `reply:${id}`, parsed.idempotencyKey, parsed, signal, async (tx, emit) => {
            const row = await this.getThread(tx, scope, id), now = timestamp(), attachments = await this.attachments.claim(tx, scope, access.actor, id, parsed.attachmentIds ?? []), comment: Comment = { id: this.runtime.uuid(), threadId: id, author: access.actor, body: parsed.body, ...(parsed.color ? { color: parsed.color } : {}), ...formatOf(parsed.format), mentions: identities, createdAt: now, ...(attachments.length ? { attachments } : {}) };
            const previous = row.data.latestComment, latest = !previous || Date.parse(now) > Date.parse(previous.createdAt) || (Date.parse(now) === Date.parse(previous.createdAt) && comment.id > previous.id) ? comment : previous;
            const thread = { ...row.data, version: row.data.version + 1, updatedAt: Date.parse(row.data.updatedAt) > Date.parse(now) ? row.data.updatedAt : now, commentCount: row.data.commentCount + 1, latestComment: latest };
            await tx.put('comments', { ...scope, id: comment.id, time: now, threadId: id, data: comment }, true);
            await tx.put('threads', threadRow(thread), false);
            await this.audit(tx, access, id, 'replied', { commentId: comment.id });
            await this.event(tx, scope, id, 'updated');
            emit('replied', id, recipients(access.actor, ...participants(row.data)));
            if (identities.length) emit('mentioned', id, recipients(access.actor, ...identities));
            return thread;
        });
    }
    async update(scope: Scope, id: string, input: Update, signal: AbortSignal): Promise<Detail> {
        const access = await this.access(scope, signal), parsed = validate(httpSchemas.Update, input);
        validate(z.string().check(z.minLength(1)).check(z.maxLength(512)), id);
        if (parsed.status === undefined && parsed.anchor === undefined && parsed.assigneeId === undefined)
            throw new CollaborationError('validation', 'Choose a feedback change.');
        if (parsed.assigneeId !== undefined && !access.capabilities.assignment)
            throw new CollaborationError('validation', 'Assignment is not supported by this host.');
        const assignee = parsed.assigneeId ? (await this.identities(access, [parsed.assigneeId], signal))[0] : null;
        return this.mutate(access, `update:${id}`, parsed.idempotencyKey, parsed, signal, async (tx, emit) => {
            const row = await this.getThread(tx, scope, id);
            if (row.data.version !== parsed.expectedVersion)
                throw new CollaborationError('conflict', 'The feedback thread changed. Refetch before updating it.');
            const thread: Thread = { ...row.data, status: parsed.status ?? row.data.status, anchor: parsed.anchor ?? row.data.anchor, assignee: parsed.assigneeId === undefined ? row.data.assignee : assignee, version: row.data.version + 1, updatedAt: Date.parse(row.data.updatedAt) > Date.now() ? row.data.updatedAt : timestamp() };
            await tx.put('threads', threadRow(thread), false);
            await this.audit(tx, access, id, 'updated', { before: { status: row.data.status, anchor: row.data.anchor, assignee: row.data.assignee }, after: { status: thread.status, anchor: thread.anchor, assignee: thread.assignee } });
            await this.event(tx, scope, id, 'updated');
            if (thread.status !== row.data.status) emit('status', id, recipients(access.actor, ...participants(row.data)));
            if (thread.assignee && thread.assignee.id !== row.data.assignee?.id) emit('assigned', id, recipients(access.actor, thread.assignee));
            return thread;
        });
    }
    // ADR 0003 part A: comment editing, deletion, reactions and search
    private requireCapability(access: Access, name: V3Capability, label: string) {
        if (!access.capabilities[name]) throw new CollaborationError('validation', `${label} is not supported by this host.`);
    }
    private async ownComment(tx: Transaction, access: Access, threadId: string, commentId: string, editable: boolean) {
        const thread = await this.getThread(tx, access.scope, threadId), row = await tx.get<Comment>('comments', access.scope, commentId);
        if (!row || row.threadId !== threadId || row.data.threadId !== threadId || row.data.deletedAt) throw new CollaborationError('not_found', 'This comment is unavailable or was deleted.');
        if (editable && row.data.author.id !== access.actor.id && !access.capabilities.moderation) throw new CollaborationError('forbidden', 'Only the author can change this comment.');
        return { thread, row };
    }
    private async replaceComment(tx: Transaction, access: Access, thread: RecordValue<Thread>, row: RecordValue<Comment>, comment: Comment, action?: string, data?: History['data']) {
        if (comment !== row.data) await tx.put('comments', { ...row, data: comment }, false);
        const next: Thread = { ...thread.data, version: thread.data.version + 1, updatedAt: Date.parse(thread.data.updatedAt) > Date.now() ? thread.data.updatedAt : timestamp(), latestComment: thread.data.latestComment?.id === comment.id ? comment : thread.data.latestComment };
        await tx.put('threads', threadRow(next), false);
        if (action) await this.audit(tx, access, next.id, action, data ?? {});
        await this.event(tx, access.scope, next.id, 'updated');
        return next;
    }
    async editComment(scope: Scope, threadId: string, commentId: string, input: EditComment, signal: AbortSignal): Promise<Detail> {
        const access = await this.access(scope, signal), parsed = validate(httpSchemas.EditComment, input), mentions = parsed.mentions ?? [];
        validate(idPair, [threadId, commentId]);
        this.requireCapability(access, 'editing', 'Comment editing');
        this.validateContent(parsed.body, mentions, access, parsed.format);
        const identities = await this.identities(access, mentions, signal);
        return this.mutate(access, `edit:${threadId}:${commentId}`, parsed.idempotencyKey, parsed, signal, async (tx, emit) => {
            const { thread, row } = await this.ownComment(tx, access, threadId, commentId, true), before = row.data;
            const { format: _format, ...rest } = before, comment: Comment = { ...rest, body: parsed.body, ...formatOf(parsed.format), mentions: identities, editedAt: timestamp() };
            const result = await this.replaceComment(tx, access, thread, row, comment, 'comment.edited', { commentId, before: { body: before.body, format: before.format ?? 'plain', mentions: before.mentions.map(item => ({ id: item.id, name: item.name })) } });
            emit('edited', threadId, recipients(access.actor, ...participants(thread.data, before.author)));
            const added = identities.filter(item => !before.mentions.some(old => old.id === item.id));
            if (added.length) emit('mentioned', threadId, recipients(access.actor, ...added));
            return result;
        });
    }
    async deleteComment(scope: Scope, threadId: string, commentId: string, input: Mutation, signal: AbortSignal): Promise<Detail> {
        const access = await this.access(scope, signal), parsed = validate(httpSchemas.DeleteComment, input);
        validate(idPair, [threadId, commentId]);
        this.requireCapability(access, 'editing', 'Comment deletion');
        return this.mutate(access, `delete:${threadId}:${commentId}`, parsed.idempotencyKey, parsed, signal, async (tx, emit) => {
            const { thread, row } = await this.ownComment(tx, access, threadId, commentId, true), before = row.data;
            const result = await this.replaceComment(tx, access, thread, row, tombstone(before, timestamp()), 'comment.deleted', { commentId, before: { body: before.body, format: before.format ?? 'plain', mentions: before.mentions.map(item => ({ id: item.id, name: item.name })), attachments: (before.attachments ?? []).map(item => item.id) } });
            emit('deleted', threadId, recipients(access.actor, ...participants(thread.data, before.author)));
            return result;
        });
    }
    async react(scope: Scope, threadId: string, commentId: string, input: React, signal: AbortSignal): Promise<Detail> {
        const access = await this.access(scope, signal), parsed = validate(httpSchemas.React, input);
        validate(idPair, [threadId, commentId]);
        this.requireCapability(access, 'reactions', 'Reactions');
        return this.mutate(access, `react:${threadId}:${commentId}`, parsed.idempotencyKey, parsed, signal, async (tx) => {
            const { thread, row } = await this.ownComment(tx, access, threadId, commentId, false), id = this.validation.digest({ commentId, actor: access.actor.id, emoji: parsed.emoji });
            const existing = await tx.get<ReactionRecord>('reactions', scope, id);
            if ((existing?.data.on ?? false) === parsed.on) return thread.data; // already in the requested state
            const now = timestamp();
            await tx.put('reactions', { ...scope, id, time: existing?.time ?? now, threadId, actorId: access.actor.id, data: { commentId, emoji: parsed.emoji, on: parsed.on, updatedAt: now } }, !existing);
            return this.replaceComment(tx, access, thread, row, row.data);
        });
    }
    async search(scope: Scope, input: SearchQuery, signal: AbortSignal): Promise<Page<SearchHit>> {
        const access = await this.access(scope, signal), query = validate(httpSchemas.SearchQuery, input), limit = query.limit ?? 20, needle = query.text.trim();
        this.requireCapability(access, 'search', 'Search');
        if (!needle) throw new CollaborationError('validation', 'Enter text to search for.');
        const binding = this.binding(scope, 'search', { text: needle.toLowerCase(), status: query.status });
        let before = query.cursor ? this.validation.decodeCursor(this.backend.cursorSecret, binding, query.cursor, edgeSchema) : undefined;
        return this.backend.snapshot(signal, async (tx) => {
            const hits: SearchHit[] = []; let scanned = 0, more = false;
            // document and IndexedDB stores scan; each request examines a bounded number of threads and resumes by cursor
            scan: while (true) {
                const rows = await tx.scan<Thread>('threads', scope, { status: query.status, before, direction: 'desc', limit: 100 });
                for (const [index, row] of rows.entries()) {
                    signal.throwIfAborted(); scanned++; before = { time: row.time, id: row.id };
                    const hit = await this.match(tx, scope, row.data, needle);
                    if (hit) hits.push(hit);
                    if (hits.length === limit || scanned >= SEARCH_SCAN) { more = index < rows.length - 1 || rows.length === 100; break scan; }
                }
                if (rows.length < 100) break;
            }
            return { items: hits, nextCursor: more && before ? this.validation.encodeCursor(this.backend.cursorSecret, binding, before) : null };
        });
    }
    private async match(tx: Transaction, scope: Scope, thread: Thread, needle: string): Promise<SearchHit | undefined> {
        let after: { time: string; id: string } | undefined;
        do {
            const rows = await tx.scan<Comment>('comments', scope, { threadId: thread.id, after, limit: 100 });
            for (const row of rows) {
                if (row.data.deletedAt) continue;
                const text = snippet(row.data.body, needle); if (text) return { thread, commentId: row.data.id, snippet: text };
            }
            after = rows.length === 100 ? { time: rows[99].time, id: rows[99].id } : undefined;
        } while (after);
        const label = snippet(thread.anchor.label, needle);
        return label ? { thread, snippet: label } : undefined;
    }
    async changes(scope: Scope, cursor: string | undefined, signal: AbortSignal): Promise<ChangePage> {
        await this.access(scope, signal);
        const binding = this.binding(scope, 'changes', {}), after = cursor ? this.validation.decodeCursor(this.backend.cursorSecret, binding, cursor, sequenceSchema) : undefined;
        return this.backend.snapshot(signal, async (tx) => {
            const clock = await tx.get<{
                value: string;
            }>('scopes', scope, 'clock'), current = clock?.data.value ?? '0';
            if (after === undefined)
                return { items: [], cursor: this.validation.encodeCursor(this.backend.cursorSecret, binding, current), hasMore: false, reset: false };
            if (BigInt(after) > BigInt(current))
                throw new CollaborationError('validation', 'Feedback cursor is ahead of this scope.');
            const boundary = after.padStart(20, '0'), rows = await tx.scan<ChangePage['items'][number]>('events', scope, { after: { time: boundary, id: boundary }, limit: 101 }), items = rows.slice(0, 100), last = items.at(-1);
            return { items: items.map(row => row.data), cursor: this.validation.encodeCursor(this.backend.cursorSecret, binding, last ? String(BigInt(last.time)) : current), hasMore: rows.length > 100, reset: false };
        });
    }
}
