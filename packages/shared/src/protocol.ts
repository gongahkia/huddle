import * as z from "zod/mini";
import { feedbackSnapshotSchema, portableShapes as s } from './portable';
import { REACTIONS, V3_CAPABILITIES } from './collaboration';
const capabilities = z.strictObject({ mentions: z.boolean(), assignment: z.boolean(), directory: z.boolean(), commentColors: z.optional(z.boolean()), ...Object.fromEntries(V3_CAPABILITIES.map(name => [name, z.optional(z.boolean())])) as Record<(typeof V3_CAPABILITIES)[number], z.ZodMiniOptional<z.ZodMiniBoolean>> });
const identity = z.strictObject({ id: s.id, name: z.string().check(z.minLength(1)).check(z.maxLength(1000)) });
const scope = z.strictObject({ workspace: s.id, environment: s.id });
const page = <T extends z.ZodMiniType>(item: T) => z.strictObject({ items: z.array(item), nextCursor: z.nullable(z.string().check(z.minLength(1)).check(z.maxLength(2048))) });
const counts = z.strictObject({ threads: s.count, comments: s.count, history: s.count, flows: z.optional(s.count) });
const mapping = z.strictObject({ environmentMap: z.record(z.string(), s.id), originMap: z.record(z.string(), z.url()), identityMap: z.record(z.string(), s.id) });
const rejected = z.array(z.strictObject({ recordId: s.id, reason: z.string() }));
const mutation = { idempotencyKey: s.id };
const body = z.string().check(z.minLength(1)).check(z.maxLength(100000)), mentions = z.optional(z.array(s.id).check(z.maxLength(1000)));
const content = { body, color: z.optional(s.color), mentions, format: z.optional(z.enum(['plain', 'markdown-lite'])), attachmentIds: z.optional(z.array(s.id).check(z.maxLength(20))) };
const pageField = z.string().check(z.minLength(1)).check(z.maxLength(4096)), pageUrl = z.url().check(z.maxLength(8192));
const stepInput = { page: pageField, pageUrl, title: z.string().check(z.minLength(1)).check(z.maxLength(1000)), anchor: z.optional(s.anchor), threadId: z.optional(s.id), attachmentId: z.optional(s.id) };
const flowDetail = z.strictObject({ flow: s.flow, threads: z.array(s.thread).check(z.maxLength(200)) });
const errors = z.enum(['unauthenticated', 'forbidden', 'validation', 'not_found', 'conflict', 'rate_limited', 'timeout', 'network', 'unavailable']);
export const httpSchemas = {
    FeedbackSnapshot: feedbackSnapshotSchema,
    Session: z.strictObject({ actor: identity, scope, capabilities }),
    ThreadPage: page(s.thread),
    Detail: z.strictObject({ thread: s.thread, comments: page(s.comment), history: page(s.history) }),
    Create: z.strictObject({ ...mutation, page: pageField, pageUrl, release: z.optional(z.string().check(z.maxLength(1000))), viewContext: z.optional(z.json()), anchor: s.anchor, ...content, flowId: z.optional(s.id), flowStepId: z.optional(s.id), journey: s.journey }),
    Reply: z.strictObject({ ...mutation, ...content }),
    Update: z.strictObject({ ...mutation, expectedVersion: z.int().check(z.gt(0)), status: z.optional(s.status), anchor: z.optional(s.anchor), assigneeId: z.optional(z.nullable(s.id)) }),
    // v3 (ADR 0003)
    EditComment: z.strictObject({ ...mutation, body, format: z.optional(z.enum(['plain', 'markdown-lite'])), mentions }),
    DeleteComment: z.strictObject(mutation),
    React: z.strictObject({ ...mutation, emoji: z.enum(REACTIONS), on: z.boolean() }),
    SearchQuery: z.strictObject({ text: z.string().check(z.minLength(1)).check(z.maxLength(500)), status: z.optional(s.status), cursor: z.optional(z.string().check(z.maxLength(2048))), limit: z.optional(z.int().check(z.gte(1)).check(z.lte(50))) }),
    SearchPage: page(z.strictObject({ thread: s.thread, commentId: z.optional(s.id), snippet: z.string().check(z.maxLength(500)) })),
    Attachment: s.attachmentRef,
    AttachmentUpload: z.strictObject({ contentType: z.enum(['image/png', 'image/jpeg', 'image/webp']), width: z.int().check(z.gt(0)).check(z.lte(100000)), height: z.int().check(z.gt(0)).check(z.lte(100000)), capture: z.optional(s.attachmentRef.shape.capture) }),
    FlowPage: page(s.flow),
    FlowDetail: flowDetail,
    CreateFlow: z.strictObject({ ...mutation, name: z.string().check(z.minLength(1)).check(z.maxLength(1000)), description: z.optional(z.string().check(z.maxLength(100000))), steps: z.array(z.strictObject(stepInput)).check(z.maxLength(200)) }),
    UpdateFlow: z.strictObject({ ...mutation, expectedVersion: z.int().check(z.gt(0)), name: z.optional(z.string().check(z.minLength(1)).check(z.maxLength(1000))), description: z.optional(z.string().check(z.maxLength(100000))), status: z.optional(s.status), steps: z.optional(z.array(z.strictObject({ ...stepInput, id: z.optional(s.id) })).check(z.maxLength(200))) }),
    ChangePage: z.strictObject({ items: z.array(z.strictObject({ threadId: s.id, kind: z.enum(['created', 'updated', 'imported']), flowId: z.optional(s.id) })).check(z.maxLength(100)), cursor: s.id, hasMore: z.boolean(), reset: z.boolean() }),
    Directory: page(identity),
    Export: z.strictObject({ scope: s.scope, format: z.enum(['json', 'markdown']) }),
    Upload: z.strictObject({ uploadId: s.id, digest: z.string().check(z.regex(/^[a-f0-9]{64}$/)) }),
    PreviewRequest: z.strictObject({ uploadId: s.id, digest: z.string().check(z.regex(/^[a-f0-9]{64}$/)), mapping }),
    ImportPreview: z.strictObject({ id: s.id, digest: z.string().check(z.regex(/^[a-f0-9]{64}$/)), scope, mapping, counts, historicalAuthors: z.array(s.attribution), conflicts: rejected, expiresAt: s.timestamp }),
    Execute: z.strictObject({ ...mutation, previewId: s.id, digest: z.string().check(z.regex(/^[a-f0-9]{64}$/)) }),
    ImportJob: z.strictObject({ id: s.id, state: z.enum(['pending', 'running', 'complete', 'failed']), expected: counts, processed: counts, rejected, error: z.optional(z.string()) }),
    Error: z.strictObject({ error: z.strictObject({ code: errors, message: z.string(), retryAfterMs: z.optional(z.int().check(z.gte(0))) }) }),
};
