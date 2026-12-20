# Attachments, screenshot capture and embedded-content anchors

ADR 0003 part B. All of it is optional: a host enables it by returning `attachments: true` in the session capabilities. A host that leaves it off behaves exactly as v2, and the widget shows no capture controls.

## Store and HTTP contract

| Operation | `ReviewStore` | HTTP (`/api/huddle/v2`) |
| --- | --- | --- |
| Stage an upload | `uploadAttachment(scope,{contentType,width,height,capture?,chunks})` → `AttachmentRef` | `POST /attachments?workspace&environment`, raw image body, `Content-Type: image/png\|jpeg\|webp`, `X-Huddle-Attachment: {"width":…,"height":…,"capture":…}` → 201 |
| Reference | `attachmentIds` (max 20) on `create` / `reply` | same JSON fields |
| Download | `attachment(scope,id)` → `Download` | `GET /attachments/{id}?workspace&environment` → image bytes |
| Expiry cleanup | `cleanupAttachments(scope,signal,limit?)` | host job; not an HTTP route |

- **Validation:** only PNG, JPEG and WebP. The store reads the magic bytes, dimensions and end marker (it never decodes pixels), requires them to equal the declared type, width and height, and records size and sha256 `digest`. SVG, GIF, HTML or truncated files are rejected.
- **Limits:** 5 MiB by default; set `new ReviewStore(backend,authorize,members,{attachments:{maxBytes,ttlMs}})` (1 KiB–64 MiB; expiry 1 minute–30 days, default 24 hours). The HTTP handler also applies `uploadLimitBytes`.
- **Staging:** an upload belongs to its uploader until a `create`/`reply` from the same actor references it before it expires. Only the uploader can read a staged upload (for preview). Once referenced, it is part of the thread and any reader authorized for that scope can download it. A reference cannot be reused, moved to another scope or claimed by another actor.
- **Downloads** carry `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.
- **Cleanup:** `cleanupAttachments` removes expired, never-referenced uploads and their chunks. Referenced attachments are never removed by cleanup.

### Where bytes live

- **SQLite, PostgreSQL, MySQL, MongoDB and local (IndexedDB):** 256 KiB base64 chunks in the `blobs` collection (storage schema 2), written in the same transaction as the attachment record. In local review the chunks count toward the IndexedDB byte bound (`localStorage.maxBytes`, default 32 MiB); the local attachment limit defaults to 2 MiB (`attachmentBytes`).
- **Document stores (S3, GitHub, git remote):** never inside the 32 MiB feedback document. `DocumentTransport` has an optional `blobs` extension; the bundled transports implement it as immutable content-addressed objects:
  - S3: `<blobPrefix>sha256/<digest>` (default `blobs/` beside the document key), created with `If-None-Match: *` and never overwritten.
  - Git: `sha256/<digest>` files committed to a separate branch (`attachmentBranch`, default `<branch>-attachments`), so attachment writes never contend with the document's compare-and-swap and stay reachable in history.
  - A custom transport without `blobs` reports attachments as unavailable instead of storing bytes in the document.
  - Content addressing means cleanup removes only the expired *record*; the immutable object stays (another record may share it). Use storage lifecycle rules or an offline sweep if orphaned objects matter.

### Exports and imports

- Exports reference attachments by default. When any exported comment has attachments the snapshot is `huddle.feedback.v3` with `attachments` refs and `counts.attachments`; otherwise exports remain v2.
- `ExportScope.includeAttachments: true` embeds base64 `data` in JSON exports. It fails with `validation` if the encoded data would exceed 90% of the transfer byte limit, so the file stays importable. Markdown lists refs only.
- Imports verify every embedded image (type, dimensions, size, digest) during staging and restore it with its original ID in the destination scope. Refs without data stay as references; their download reports `not_found`. An ID already holding different content is a rejected record. Restored attachments are stored when their comment is written, so an abandoned import can leave unreferenced attachment records behind.

## Widget capture

The composer's **Add screenshot or image** button opens a menu with **Screenshot** and **Attach image** (PNG, JPEG or WebP from a file picker). Pasting or dropping an image into the composer also attaches it; such images carry no capture metadata. **Exact capture** is no longer offered in the widget (the code remains in the capture chunk but is unreachable from the UI). **Screenshot** opens an area picker: drag to select, or use **Capture visible page** (keyboard default); Escape cancels. Up to six screenshots per comment are previewed with **Remove** buttons before posting. Nothing is uploaded until **Post**; the upload is reused if posting is retried. Threads show thumbnails; each opens a full-size viewer dialog (Escape or Close returns focus to the thumbnail).

The capture code loads only when a screenshot is taken, outside the 76,800-byte core budget. ESM builds load it as a code-split chunk (≈3.5 KB gzip). The single-file `local-embed.js` loads `huddle-capture.js` (≈3.3 KB gzip, an ES module) from the same directory as itself, so deploy both files together; under a host CSP the script's origin must be allowed by `script-src` (as `'self'` for a same-origin install). If the file is missing, **Screenshot** reports that the screenshot could not be captured and posting without it still works. The team `embed.js` has headroom and still includes capture inline. Flows, triage and journey (`huddle-flows.js`, requested when the widget mounts so the journey trail can record) and the transfer panel (`huddle-transfers.js`, requested when **Transfer feedback** is first opened) load the same way, as code-split chunks in ESM builds; the package consumer check counts only code loaded up front against the budget and reports on-demand bytes separately.

### Screenshot (DOM render, default)

No permission prompt. Huddle clones the page into an SVG `foreignObject` and rasterizes it in the browser. Huddle's own UI is left out; elements matched by `data-huddle-exclude`, `data-feedback-ui`, password fields or the host's `excludeElement` are replaced by grey blocks; typed values in inputs and textareas are never rendered. Only the encoded PNG (or WebP/JPEG above 1.5 MiB) is uploaded—no HTML, text or URLs.

Fidelity limits (it is an approximation, not a pixel copy):

- Cross-origin images, `<video>` without readable frames, tainted canvases and cross-origin frames become grey blocks. Same-origin frames are rendered (two levels deep).
- Cross-origin stylesheets cannot be read; CSS `url()` backgrounds, web fonts and other external resources are not loaded inside the rendered image, so fallback fonts and missing background images are expected.
- Open shadow roots are flattened (their styles lose scoping; slotted content is inlined). Closed shadow roots render only their light DOM.
- Nested scroll positions render at the top; page scroll and `position: fixed` are preserved. Hover/focus states, animations, form state other than checkboxes/radios/selects and `<dialog>` top-layer ordering may differ.
- The host CSP must allow `img-src data: blob:` (the render is a `data:` SVG image; thumbnails are `blob:` URLs).

### Exact capture (screen capture, not offered in the widget since the redesign)

Uses `getDisplayMedia`; the browser asks for permission **every time** and the stream is stopped after a single frame. Huddle's UI is hidden while the frame is taken and host-excluded elements are painted over with grey blocks. Only a shared **browser tab** whose aspect ratio matches the page is accepted; windows or screens are refused so other applications are never uploaded. A declined prompt is not reported as an error. Automated tests substitute a fixture stream for the browser's picker, which automation cannot answer.

## Anchors in frames, shadow roots and regions

- `frames`: selector path from the mounting document through same-origin iframes; `shadowHosts`: selector path through open shadow roots inside the final document. Pins follow frame scrolling and are hidden when scrolled outside the frame's visible area.
- `kind: 'region'` stores a normalized rectangle (`x`,`y` plus `region.width/height`) on its container element. The widget creates region pins for canvas, video, embed/object elements, a drag across any target, targets whose selector would be too long (relative to `body`), cross-origin frames and custom elements that look like closed shadow hosts (a heuristic: closed roots are not observable).
- While picking, cross-origin frames are covered by a dashed shield; clicking it pins a region of the frame element. Frames inside shadow roots are unsupported and fall back to a region on the containing top-level element.

## Playground

`pnpm examples:playground` → **Embeds** (`/playground/app/embeds`) has a canvas chart, an open-shadow badge, a closed-shadow badge, a same-origin frame and a partner frame served from `127.0.0.1` (another origin), with seeded frame, shadow and canvas-region threads. Full host capabilities enable screenshots on every page; **Basic commenting** disables them.

## Known limitations and verification (2026-12-20)

- Draft screenshots live in memory only: a reload discards them even though the text draft is restored.
- Exact capture was verified only with a fixture `getDisplayMedia` stream in Chromium and Firefox; real browser pickers, `preferCurrentTab` (Chromium-only) and `displaySurface` reporting in Firefox/Safari were not exercised. WebKit could not be launched in this environment.
- Attachment conformance passes on SQLite, the S3/GitHub simulations, a real local git remote and IndexedDB (browser tests). PostgreSQL, MySQL and MongoDB specs exist but were not run locally (no database fixtures).
- Bundle sizes (gzip): `huddle.js` 35,845; `embed.js` 40,179; `local-embed.js` 68,181 (70,979 before capture moved to `huddle-capture.js`, 3,344); local ESM graph 68,500; lazy ESM capture chunk 3,488 (budget 76,800).
