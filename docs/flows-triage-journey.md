# Flows, triage board and journey trail

Part C of [ADR 0003](decisions/0003-review-contract-v3.md). These features help UI/UX engineers review journeys that span several pages. Each one is off unless the host turns on its capability in the session it returns. A host that enables none of them behaves exactly as before.

| Capability | Enables |
| --- | --- |
| `flows` | Flow records, the **Flows** view, flow-step comments, `GET /threads?flowId=` |
| `triage` | Thread and flow status `in_progress`, the **Board** view, the **Start progress** / **Stop progress** thread actions |
| `journey` | A journey trail attached to new threads, shown in the composer and in the thread detail |

The browser-local adapter (`createLocalOptions`) enables `flows` and `triage`. It enables `journey` only when you pass `capabilities: {journey: true}`. A host can still hide any feature in the widget with `capabilities: {flows: false}` and the like.

## Flows

A flow is an ordered list of steps, `{id, page, pageUrl, title, anchor?, attachment?, threadId?}`, plus a name, an optional description and a status. Each flow owns a discussion thread. That thread starts with no comments, has `flowId` set, and records the flow's history (`flow.created`, `flow.updated` with before and after name, description, status and step IDs).

- `createFlow` needs at least one step. The discussion thread is placed on the first step's page.
- `updateFlow` needs `expectedVersion`, like thread updates; a stale version fails with `conflict`. If you send `steps`, they replace the whole ordered list. To keep a step, send its `id`. A step without an `id` is new. Unknown or repeated IDs are rejected. A kept step keeps its screenshot unless you send a new `attachmentId`.
- A step's `threadId` must name a thread in the same workspace and environment.
- When you create a thread you can pass `flowId` and an optional `flowStepId`. The step must belong to that flow. `list({flowId})` returns the flow's threads, including its discussion thread.
- `flow(id)` returns `{flow, threads}`. `threads` holds the discussion thread, threads linked from steps and threads created on the flow, up to 200.
- Retries are idempotent per actor, operation and key, the same as other mutations. Change events for flows use the discussion thread's `threadId` and carry `flowId`.

HTTP routes: `GET /flows` (status, cursor, limit), `POST /flows`, `GET /flows/{id}`, `PATCH /flows/{id}`. They return `not_found` when the host API has no flow methods or the session lacks `flows`. See [huddle.http.v2.openapi.json](schema/huddle.http.v2.openapi.json).

### In the widget

1. In **Flows**, name a flow and choose **Start flow from this page**. The current page becomes step 1, and the widget starts **recording**.
2. While recording, a banner stays at the top of the panel, including after full page loads on the same origin. The recording is saved with the widget's normal persistence setting. **Add this page** adds the current page as a step. **Add pinned step** lets you click an element; the step then keeps that element's anchor. **Stop recording** ends it.
3. Open a flow to see its ordered steps. Each step has **Open**, **Up**, **Down** and **Remove**, plus its threads. When the current page is one of the steps, that step is marked as the current step and you get **← Previous step**, **Next step →** and **Comment on this step**. A comment made this way stores `flowId` and `flowStepId`.
4. **Open** on another page's step saves a short-lived marker (60 seconds) and loads that page. Huddle then expands, opens the flow at that step, scrolls to the step's element and highlights it. Steps on another origin are not opened.
5. **Flow discussion** opens the flow's thread.

Per-step screenshots: the store reads `steps[].attachmentId` through `ReviewStore.resolveAttachment`, and the widget calls an optional `capture()` hook when adding a step. Both seams are in place, and the server side is covered by a test that rejects missing attachments. Screenshot capture itself is ADR 0003 part B and is not wired yet.

## Triage

With `triage`, status can be `open`, `in_progress` or `resolved` on threads and on flows. Without `triage`:

- writing `in_progress` fails with `validation`;
- readers see `in_progress` records as `open` in lists, details and flows;
- a list filtered by `open` also returns `in_progress` records, merged in list order across pages.

The **Board** view loads up to 50 recent threads per status across all pages. It shows one section per status. You can filter by flow (on the server), and by page, assignee and viewport width band (in the browser). Width bands come from the anchor's recorded viewport: narrow up to 640px, medium 641–1024px, wide above that, or unknown. Each card has a labelled native status `<select>`, so the keyboard changes it the same way it changes any select.

With triage on, the comments list no longer filters by status on the server. It lists all statuses and hides resolved threads in the browser unless **Show resolved** is checked, so `in_progress` threads stay visible.

## Journey trail and privacy

When the session has `journey`, the widget keeps a trail in memory for the current tab. It holds at most the last 20 page views and clicks.

- **What it records:** the page path, with everything from `?` or `#` removed, after your `redact` hook has run. For clicks, it records only the accessible label or text of links, buttons, summaries and elements with role button, link, tab or menuitem. Labels are cut to 80 characters and go through `redact(label, 'journey.label')`.
- **What it never records:** typed text, form field values, query strings, fragments, clicks inside Huddle, clicks on elements excluded by `data-huddle-exclude`, `data-feedback-ui` or `excludeElement`, and clicks inside inputs, textareas, selects or editable content.
- **Where it lives:** memory only. It is not written to storage, does not cross tabs, and starts over on every full page load. Same-document navigation (`pushState`, `popstate`, `hashchange`) keeps it.
- **Before posting:** a new comment's composer shows an **Attach journey** checkbox (on by default) and a chip with the step count; the chip opens the steps, each with **Remove**. Only the steps that remain are sent, as `journey` on the new thread. If the checkbox is off or no steps remain, nothing is sent.
- **On the server:** `journey` is accepted only with the capability. It allows at most 20 steps and only the actions `navigate` and `click`, and it rejects a page that contains `?` or `#`. Exports and imports carry it as part of the thread.

## Transfers

A JSON export of a workspace that has flows uses `huddle.feedback.v3`, with `flows` and `counts.flows`. Exports without flows stay `huddle.feedback.v2`. An export narrowed by page or status leaves flows out and removes `flowId`/`flowStepId` from the exported threads, so the file never points at records it does not contain. Markdown exports add a section per flow.

Imports accept both formats. Flows are imported after their threads. Flow IDs, discussion thread IDs and step thread IDs get new destination IDs in the same way as thread IDs, origin mapping applies to step URLs, and import progress reports `flows`.

## Verification and limits

- Storage conformance (`tests/conformance/flows.ts`) runs from `storageConformance`, so it covers SQLite, the simulated S3 and GitHub stores and a real bare git remote. PostgreSQL, MySQL and MongoDB run the same suite only when their fixtures are available. No such fixtures exist on the development host, so those three are typechecked only.
- The browser test is `tests/browser/flows.spec.ts`, in Chromium and Firefox. It records a flow across a pushState page and a full document load, reorders the steps, walks them across document loads, posts a step comment after removing a journey step, and changes status from the board. Both views pass axe. WebKit is unverified on this host (missing `libicudata.so.74`).
- The board shows the most recent 50 threads per status and does not page past them.
- The journey trail does not survive a full page load. This follows from the ADR's in-memory rule.
