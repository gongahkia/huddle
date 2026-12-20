# ADR 0003: Review contract v3 for UI/UX and multipage flow review

Status: proposed. Direction confirmed by the repository owner on 20 December 2026 (screenshot capture, auditable author-only edit/delete, flows, parallel delivery). Implementation details below await review.

## Context

Huddle's v2 contract supports pinned/page threads, replies, resolve, assignment, mentions, colors and transfers. UI/UX engineers also need to correct their own comments, show what they saw, discuss journeys that span pages, triage across pages, and be notified. Comparable tools offer these. Every one of them changes the shared contract, all seven storage backends and the widget, so the contract lands first and features are delivered in parallel against it.

## Decision

### Compatibility

- Every v3 feature is optional and enabled by a host capability flag, following the comment-color precedent. A host that enables nothing behaves exactly as v2.
- The portable format adds `huddle.feedback.v3` (published as `docs/schema/huddle.feedback.v3.schema.json`); the parser accepts v2 and v3, and flows/attachments require v3. Exports keep emitting v2 until a feature part adds v3 records to exports, so existing readers are unaffected by the foundation.
- Storage schema version 2 adds the `flows`, `attachments`, `blobs` and `reactions` collections. Each `install*` upgrades version 1 to 2 additively when invoked deliberately; opening a version 1 store fails with an instruction to run installation. Unknown versions still fail. Document stores (S3, git) need no upgrade. The PostgreSQL, MySQL and MongoDB upgrade paths are typechecked only until their fixture suites run.

### Capabilities

`Capabilities` gains optional booleans: `editing`, `reactions`, `richText`, `search`, `attachments`, `flows`, `triage`, `journey`, `moderation`. `moderation` lets an actor edit/delete others' comments; otherwise only the author can.

### Comments

- **Edit:** author-only (or moderation). Sets `editedAt`; the previous body and mentions are recorded in thread history (`comment.edited`).
- **Delete:** author-only (or moderation). The comment becomes a tombstone: `deletedAt` set, `body` empty, mentions/attachments cleared. The previous content is recorded in history (`comment.deleted`), so deletion is auditable, not erasure. Erasure for privacy requests is a separate host operation outside this ADR. Git-backed stores retain all versions in git history regardless.
- **Reactions:** a fixed set of 8 emoji; one reaction per actor per emoji, toggled. Comments carry aggregated `reactions: {emoji, count, reacted}[]`.
- **Rich text:** `format: 'plain' | 'markdown-lite'`. Markdown-lite allows bold, italic, inline code, code blocks, links (http/https/mailto only) and lists. It is parsed to a fixed node tree and rendered with DOM APIs; HTML is never interpreted. Plain stays the default and the export form is the source text.
- **Search:** `search(scope, {text, status?, cursor, limit})` returns threads with a bounded snippet. Matching is case-insensitive substring over comment bodies and thread labels in the authorized scope. Database stores use indexed text where available; document stores scan.

### Attachments and capture

- `AttachmentRef = {id, contentType: image/png|image/jpeg|image/webp, bytes, width, height, digest, capture?}` where `capture` records method (`dom` or `display`), viewport, device pixel ratio and optional region.
- Upload is a staged two-step operation like imports: upload bytes (default limit 5 MiB, host-configurable), receive a ref, reference it from a create/reply/flow step within the expiry window. Unreferenced uploads expire. Downloads are authorized per scope.
- Bytes live in a new `blobs` collection for database stores and as immutable content-addressed objects for document stores, never inside the single feedback document.
- Capture defaults to in-browser DOM rendering (no permission prompt; may omit cross-origin images, video and some effects). A second control uses browser screen capture for exact pixels and asks permission every time. Captures exclude Huddle's own UI.
- Exports reference attachments by default; JSON export may include them base64-encoded when requested, within transfer limits.

### Anchors

`Anchor.kind` gains `region` (normalized rectangle, for canvas and anything without a stable element). Anchors gain optional `frames` (selector path through same-origin iframes) and `shadowHosts` (selector path through open shadow roots). Cross-origin iframes and closed shadow roots remain unsupported and fall back to a region pin on the containing element.

### Flows and triage

- `Flow = {id, name, description?, status, steps: FlowStep[], createdBy, createdAt, updatedAt, version}`; `FlowStep = {id, page, pageUrl, title, anchor?, attachment?, threadId?}`. A flow has its own discussion thread; steps can link existing threads. Steps are ordered and versioned with optimistic concurrency like threads.
- Threads gain optional `flowId` and `flowStepId`.
- With `triage`, thread status adds `in_progress`. Readers without `triage` treat it as open. The board groups threads by status and filters by flow, page, assignee and viewport width band.
- **Journey trail** (`journey`, host opt-in): the widget keeps an in-memory trail of the last 20 same-origin page views and clicked element labels in the current tab, and attaches it to a new thread. It records no typed input, no query strings and no values of form fields. Reviewers see and can remove the trail before posting.

### Notifications

`ReviewStore` accepts `onActivity(event)`, called after commit with `{kind: 'created'|'replied'|'mentioned'|'assigned'|'status'|'edited'|'deleted'|'flow', scope, threadId?, flowId?, actor, recipients}`. Huddle sends nothing itself; the host forwards to email, Slack or its own notifications. Hook failures are reported to the host and never roll back feedback.

## Delivery

1. Contract foundation (this ADR): types, HTTP/portable schemas, v2→v3 import, storage schema version 2 in all backends, capability plumbing.
2. In parallel against the foundation: (A) comment editing/deletion, reactions, rich text, search and notifications; (B) attachments, capture and frame/shadow/region anchors; (C) flows, triage board, journey trail and per-step screenshots.
3. After merge: framework proof across all fixtures and the playground, per ADR 0001.

Each part follows ADR 0001: UI is reviewed in Huddle's playground first; nothing here authorizes a Pronto refresh or deployment.

## Consequences

The widget and contract grow substantially; the bundle budget (76,800 bytes gzip) is a hard constraint, so capture and rich text load on demand. Parallel delivery touches shared files (`engine.ts`, `store.ts`, `http.ts`); merges are expected and each part rebases on the foundation. Accessibility, keyboard support and reduced motion apply to every new control.
