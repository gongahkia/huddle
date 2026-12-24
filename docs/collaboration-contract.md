# Host collaboration contract v2

This is the contract for the approved frontend-only design in [implementation-plan.adoc](implementation-plan.adoc). Implementation and acceptance are tracked in [frontend-progress.md](frontend-progress.md). The transitional v0.1 service does not implement this protocol. The new browser API will ship privately as v0.2.0.

The normative TypeScript interface is `packages/shared/src/collaboration.ts`. Public IDs and cursors are opaque case-sensitive strings, not UUIDs or sequence numbers. JSON timestamps are ISO 8601 with an explicit timezone. All async adapter methods accept an AbortSignal. An aborted request does not prove that a write was rolled back. Only explicit retry of the unchanged payload with the original idempotency key resolves an uncertain write.

## HTTP binding

Optional attachment routes (`POST /attachments`, `GET /attachments/{id}`) are described in [attachments.md](attachments.md) and the OpenAPI document.

The optional browser HTTP helper defaults to same-origin `/api/huddle/v2`, configurable by the host. It sends host session cookies, never Huddle bearer credentials. The host supplies its existing CSRF integration; every mutation must pass it, including staging and exports that create jobs. Cross-origin deployments require an explicit host policy. Database drivers and HTTP handlers stay outside the browser package.

All requests carry the requested `workspace` and `environment` as query parameters, except export, which carries its scope in the JSON body. Query values are percent-encoded. They request scope; they do not establish access. Host authorization checks identity, workspace and environment on **every** operation, including job progress and download. Unknown body/query properties are rejected. Responses containing private data use `Cache-Control: private, no-store`.

Success responses are direct JSON DTOs, without a wrapping envelope, except export downloads. All record IDs appearing in route segments are percent-encoded exactly once. The endpoint table names types in the TypeScript contract; cursors belong to their original scope, filters and collection, and cannot be interchanged.

| Method and relative path | Request | Success |
| --- | --- | --- |
| GET `/session` | Scope query | 200 Session with a host-approved reviewer; denied access is an error |
| GET `/threads` | Scope + ListQuery (optional `flowId` with `flows`) | 200 Page<Thread> |
| GET `/threads/{id}` | Scope + DetailQuery | 200 Detail |
| POST `/threads` | Create JSON | 201 Detail |
| POST `/threads/{id}/replies` | Reply JSON | 200 Detail |
| PATCH `/threads/{id}` | Update JSON | 200 Detail |
| GET `/changes` | Scope + optional cursor | 200 ChangePage |
| GET `/flows` | Scope + optional status/cursor/limit | 200 Page<Flow>; `not_found` without `flows` |
| POST `/flows` | CreateFlow JSON | 201 FlowDetail |
| GET `/flows/{id}` | Scope | 200 FlowDetail |
| PATCH `/flows/{id}` | UpdateFlow JSON | 200 FlowDetail |
| GET `/directory` | Scope + optional search/cursor | 200 Page<Identity>; absent when unsupported |
| POST `/exports` | `{scope: ExportScope, format: 'json'|'markdown'}` | 200 streamed download |
| POST `/imports/uploads` | Scope; application/json byte stream | 201 `{uploadId,digest}` after bounded staging |
| POST `/imports/previews` | `{uploadId,digest,mapping: ImportMapping}` | 200 ImportPreview |
| POST `/imports/jobs` | `{previewId,digest,idempotencyKey}` | 202 ImportJob |
| GET `/imports/jobs/{id}` | Scope | 200 ImportJob |
| PATCH `/threads/{id}/comments/{commentId}` | EditComment JSON (`editing`) | 200 Detail |
| POST `/threads/{id}/comments/{commentId}/delete` | `{idempotencyKey}` (`editing`) | 200 Detail with a tombstone |
| POST `/threads/{id}/comments/{commentId}/reactions` | React JSON (`reactions`) | 200 Detail |
| GET `/search` | Scope + `text` (1–500), optional `status`, `cursor`, `limit` 1–50 (default 20) (`search`) | 200 Page<SearchHit> |

`session` capabilities are host features, not roles. Unsupported mentions/assignment values produce a validation error rather than being dropped. Directory is available only when declared. The host selects internal authenticated review or explicitly open review. An approved anonymous identity is a reviewer, not an authentication bypass. Within a permitted integration scope, reviewers have the same declared capabilities; Huddle adds no account roles. The host derives mutation author and timestamps; create/reply bodies cannot provide them.

Default list/detail page size is 50, maximum 100. Lists order by update instant descending then ID descending using binary string ordering. Comments/history order by creation instant ascending then ID ascending. Cursors must preserve a continuation boundary even when records are concurrently updated. Hosts must document that active threads can move to a newer list position; clients deduplicate refreshed records. Detail independently pages comments and history, with null indicating exhaustion. Every record remains reachable, without display caps or a separate management UI.

Changes are bounded to 100 records per request. A missing cursor establishes a current authorized baseline; clients fetch initial lists separately. `hasMore` requests immediate continuation. `reset` means the cursor expired and clients must replace cached pages before accepting the returned baseline cursor. The cursor advances only after the corresponding invalidation reads have succeeded. A cursor must not disclose events from another scope. Optional subscriptions only accelerate invalidation; polling remains the fallback.

Mutation keys are bound to authenticated scope, actor and operation (including target ID), plus a canonical payload hash. Reusing a key for a different payload fails with conflict. Mutation, idempotency result and audit/change record commit atomically. Updates require expectedVersion and at least one changed field. Independent replies append without an expected version; concurrent replies must both persist. A stale coordination version returns conflict, prompting refetch and explicit user resolution.

Default polling is ten seconds while review is active and the tab is visible (including a collapsed sidebar), with one operation in flight, bounded backoff/jitter and catch-up on reconnect/open/visibility return. No automatic write replay. Revocation clears private UI, aborts operations and ends subscriptions; the host owns sign-in.

## Error binding

All errors return `{error: {code, message, retryAfterMs?}}`. Messages are safe for display and never contain SQL, credentials, raw upstream bodies or stack traces. HTTP mapping:

| Status | code |
| --- | --- |
| 401 | unauthenticated |
| 403 | forbidden |
| 400 / 413 / 422 | validation |
| 404 | not_found |
| 409 | conflict |
| 429 | rate_limited |
| 408 / 504 | timeout |
| 500 / 502 / 503 | unavailable |

Client network failures map to network, deadline expiry to timeout, and caller cancellation retains AbortError rather than showing an unrelated failure. `retryAfterMs`, when present, is a nonnegative integer; adapters respect it for read recovery, not automatic mutation replay.

## Portable data and transfers

The structural format is [huddle.feedback.v3.schema.json](schema/huddle.feedback.v3.schema.json) (accepting v2 and v3 snapshots; see [ADR 0003](decisions/0003-review-contract-v3.md)), generated from `packages/shared/src/portable.ts` using `pnpm exec tsx scripts/feedback-schema.ts`. Regeneration must produce no diff. The parser additionally checks actual counts, duplicate IDs, references, scope membership, thread summaries, HTTP(S) navigation URLs and absence of URL credentials. JSON is the lossless format; Markdown escapes untrusted text and is not an import format.

The machine-readable HTTP schema is [huddle.http.v2.openapi.json](schema/huddle.http.v2.openapi.json), generated with `pnpm exec tsx scripts/http-schema.ts`. Its structural schemas supplement the authorization, at-least-one-update-field, cursor and transactional rules above. Host-specific session/CSRF mechanisms cannot be replaced with a generic client-supplied identity header.

Page continuation cursors are nonempty opaque strings of at most 2,048 characters. The optional member directory returns at most 100 unique `{id,name}` entries per replaceable page and `nextCursor: string | null`. Map host account rows explicitly: extra account fields are rejected rather than serialized into review responses. Member names/IDs do not establish authorization or account provisioning.

Snapshots use separate thread/comment/history arrays, source dataset identity, explicit scope and a final `complete: true` marker. Latest comments use creation instant and binary ID ordering. Export authorization covers **all** selected environments. Workspace export includes open and resolved threads unless explicitly narrowed. The host must capture a consistent database snapshot, stream with backpressure and release it on cancellation. Truncated downloads fail parsing. Request-limited hosts may implement snapshot jobs behind their custom adapter; no mandatory worker service is introduced.

Staging validates the complete JSON before writing discussion data. The default parser limits are 32 MiB, 100,000 combined records and nesting depth 32; hosts may configure them deliberately and must bound uploads while receiving bytes. Staging is scoped to the actor and destination, expires with documented cleanup and does not fetch source URLs. Digests are lowercase SHA-256 of exact staged bytes. Preview binds digest, destination scope, mappings and expiry. Execution rechecks that binding and authorization, and requires a deliberate user action after preview.

Imports use bounded host-backed batches, durable job progress and per-record provenance `(source dataset, source record, content digest)`. Same provenance is retryable; differing content or unrelated ID collisions are conflicts. Destination IDs may differ. Provenance may include original scope/page/URL or historical identity and a flat previous-source chain; these fields are attribution, never access grants. Repeated/resumed imports must not overwrite later destination discussion. Import failures report exact rejected records; complete requires every validated record to be accounted for. All job reads recheck scope and identity. No imported author, mention or assignment creates accounts or grants access. Live identity mapping is explicit and host-approved; otherwise retain historical attribution. Environment and URL-origin mappings must be shown before execution.

The reference implementation advances one bounded batch per acknowledged POST with the same execute key; GET progress never writes. See [host transfers](host-transfers.md) for limits, expiry, cleanup and identity/URL mapping behavior.

Uninstall detaches browser imports and host routes while preserving data. Storage removal is a separate explicit host decision after a verified complete export. Migration-specific Pronto conversion belongs in Pronto, not the permanent SDK.

## Shared comment colors

The browser widget no longer offers or shows comment colors (redesign, December 2026); the contract fields, validation and transfers below are unchanged so stored data and other clients keep working.

Hosts may opt in with the optional `session.capabilities.commentColors` flag. Create/reply then accept an optional `color` chosen from `green`, `blue`, `violet`, `amber`, `rose` or `slate`. The server validates this capability and palette; arbitrary CSS is rejected. A new thread retains its initial color for its pin, and each reply retains its own color. JSON/Markdown transfers preserve these fields. Existing records without a color use the theme default. The v2 DTO/schema additions are optional for new readers; old strict readers cannot read colored exports. Upgrade the host and browser together before enabling the flag; older hosts without it receive ordinary uncolored writes. Display names and stable reviewer IDs are issued by the host, including for anonymous public review. A generated or self-chosen display name grants no access.

The explicit browser-local adapter implements the same discussion/transfer contract with IndexedDB, through the shared engine. It does not issue host credentials or grant team access. See [local/team modes](local-review.md); moving data to a host remains a deliberate validated import.

## Comment editing, deletion, reactions, rich text and search (ADR 0003 part A)

Each feature is off unless the host session declares its capability; without it the operation fails with `validation` and the widget hides the control. A HostApi without the method answers `not_found`. Mutations use the same scope/actor/operation-bound idempotency keys, atomic audit/change records and thread `version` increments as replies; each produces an `updated` change.

- **Edit (`editing`)**: only the author, or an actor with `moderation`, may edit (`forbidden` otherwise). The body, `format` and mentions are replaced; `editedAt` is set; history records `comment.edited` with the previous body, format and mentions. Omitting `format` means plain.
- **Delete (`editing`)**: same authorization. The comment becomes a tombstone (`deletedAt`, empty `body`, no mentions/attachments/format/reactions) and keeps its position, `commentCount` and `latestComment` slot. History records `comment.deleted` with the previous content, so deletion is auditable rather than erasure; anyone who can read the thread can read that history. Tombstones cannot be edited, deleted or reacted to again (`not_found`).
- **Reactions (`reactions`)**: one record per actor, comment and emoji in the `reactions` collection, toggled with `on`. Reads aggregate them onto `Comment.reactions` as `{emoji,count,reacted}` for the requesting actor, in the fixed emoji order. Toggling to the current state changes nothing. Reactions are not exported and are dropped from imported comments, because they are per-actor signals whose identities a transfer cannot map.
- **Rich text (`richText`)**: `format: 'markdown-lite'` is accepted on create, reply and edit; plain is stored implicitly. The widget parses source text to a fixed node tree (paragraphs, lists, code blocks, bold, italic, inline code, http/https/mailto links) and renders it with DOM APIs; HTML is never interpreted. Exports carry the source text and `format`.
- **Search (`search`)**: case-insensitive substring match over non-deleted comment bodies and the thread anchor label, within the authorized scope, newest thread first, one hit per thread with a snippet of at most ~160 characters. Every store currently scans: each request examines at most 2,000 threads and resumes from a cursor bound to scope, text and status, so a page may hold fewer than `limit` hits while `nextCursor` is non-null. No database text index is used yet.

### Activity notifications

`new ReviewStore(backend, authorize, directory, {onActivity, onActivityError})` calls `onActivity(event, context)` after each mutation commits; `await context.thread()` reads the committed thread and its latest 50 comments, and `@huddle/host/notify` has [ready-made handlers](notifications.md): `created`, `replied`, `mentioned` (new mentions on create/reply/edit), `assigned`, `status`, `edited` and `deleted`. Recipients are host identities derived from the thread creator, assignee, comment author or mentions, excluding the actor. Idempotent replays and rolled-back transactions emit nothing. The store awaits the hook before responding, so hosts should enqueue slow delivery. A throwing hook is passed to `onActivityError` (default `console.error`) and never rolls back feedback. Huddle sends nothing itself.

## Flows, triage and journeys

The `flows`, `triage` and `journey` capabilities (ADR 0003 part C) add flow records and routes, the `in_progress` status, and bounded journey trails on new threads. Readers without `triage` see `in_progress` as `open`. Change items for flows carry an optional `flowId`. See [flows, triage and journey](flows-triage-journey.md) for the rules and the journey privacy guarantees.
