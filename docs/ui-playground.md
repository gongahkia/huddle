# Local Huddle UI playground

Huddle's examples are the first place to review the widget UI. Pronto is the downstream engineering integration check, as recorded in [ADR 0001](decisions/0001-huddle-ui-dogfooding.md). This guide applies to the Huddle source checkout, not a separately deployed service or an installed SDK-only project.

Use Node 24.21.0 and pnpm 10.33.0:

```sh
pnpm install --frozen-lockfile
pnpm examples:playground
```

Open **http://localhost:4327/playground/**. The command builds the current SDK/examples and starts an example host bound to loopback. It creates its own marked temporary SQLite fixture, takes no database URL and accepts no Pronto credentials. Stop with Ctrl+C; only that invocation's verified disposable fixture is removed. Restarting gives a fresh dataset. Saved local feedback is fictional and lasts until the host stops; export it first if you want to retain it. A non-default loopback port can be set with `HUDDLE_BROWSER_FIXTURE_PORT`.

The Atlas example is a small working product with Overview and Settings pages, forms, a table, changing targets, a scrollable activity panel and a native preferences dialog. The persistent dock and host Feedback launcher use the actual built SDK from `/sdk`, through the real HTTP adapter and SQLite reference store. There is no playground-specific implementation of the Huddle panel or pins.

## Controls and data

- **Everyday review** includes several threads on one target, two authors, long replies/history, a mention, assignment, a resolved thread and feedback on another page.
- **Empty workspace** starts without feedback and supports creating your own page and element comments.
- **Busy workspace** adds enough threads for list paging; the long discussion and member directory also span pages.
- **Fresh private workspace** gives this browser tab its own empty workspace, kept across reloads of that tab. Automated flow tests use it so they do not change the shared datasets.
- **Reviewer** defaults to an anonymous visitor with a generated display name. Expand the **Huddle** dock to see a compact first-visit name prompt by itself. Enter your name or leave it blank to keep the suggested name, then select **Continue** to see feedback. Reload example retains its stable host-issued ID and onboarding acknowledgement. The footer name action opens a separate editor afterward. Alex/Morgan remain useful fixed personas without name onboarding, alongside a guest who can browse the example but is denied review access. **Open a second reviewer** gives another independent host-issued fixture session, even in the same browser profile. These are fictional local personas, not Huddle accounts or production session middleware.
- **Host capabilities** offers the complete UI (directory, mentions, assignment, comment editing/deletion, reactions, markdown-lite and search) or basic commenting. Everyday review seeds a **Scrollable activity** thread with rich text, reactions, an edited and a deleted comment. The **Notification hook (onActivity)** panel lists events the fictional host received after each committed change.
- **Embeds** (`/playground/app/embeds`) has a canvas chart, open and closed shadow-root badges, a same-origin frame and a partner frame on `127.0.0.1` for frame, shadow-root and region pins. Full capabilities also enable **Screenshot**/**Exact capture** in every composer; see [attachments.md](attachments.md).
- **Preview size** changes the actual iframe viewport to available desktop width, 390 × 844 or 320 × 720. It does not scale a desktop screenshot. **Open example full-page** also supports normal browser/device inspection.
- **Theme** applies coordinated host and widget light/dark tokens.
- **Service** changes the current review session's backend behavior without reloading its draft: normal, slow responses, failed writes, service unavailable or expired access. It affects subsequent review requests; the next automatic update observes read failures, or submit a draft to inspect failed-write recovery. These responses are explicitly simulated. For actual networking failure, use browser offline mode separately.

Changing reviewer, dataset or capabilities reloads the sample application; changing Service or Theme does not. Reload example keeps the process's dataset and uses the same fictional actor, so local draft restoration can be inspected. It does not delete feedback. Browser-local drafts/read markers follow the SDK's normal persistence and can outlive a fixture restart; the SQLite feedback itself does not. Fixed device previews can require scrolling the outer workbench on a short display. The fixture host also serves the existing CSR examples; their framework lifecycle controls remain separate from the canonical widget UI playground. SSR examples retain their individual build/start commands.

## UI review pass before porting

| Area | Inspect in Huddle |
| --- | --- |
| Initial states | First-visit name onboarding by itself, blank/custom name, returning reviewer, empty, seeded, busy, checking access, loading, basic capabilities and guest denial. |
| Reading | Cards, authors, counts, wrapping, Unicode, unread state, resolved filters, all pages, full reply/history/member paging. |
| Pins | Drag and keyboard-move/reset both panel and dock independently; position retention, resizing, collapse/expand transitions, reduced motion, speech-bubble shapes, shared color choices, hover and keyboard previews, Escape, shared targets, viewport edges, page scrolling and nested scrolling. |
| Writing | Add pinned/page-wide comment, a plain composer without default captured context, long labels, multiline drafts, mentions, top-level Find on page/Repin comment/Resolve thread/Assign controls, reply directly after comments, history and cancel. |
| Accessibility | Keyboard-only use, focus/return focus, readable Cancel in both picker modes and themes, labels, contrast, narrow layouts and browser zoom. |
| Navigation | Overview/Settings with active review, unsent drafts and the sidebar collapsed. |
| DOM changes | Rename, hide, remove and restore Delivery notes; check warnings and deliberate reattachment. |
| Native surfaces/privacy | Preferences dialog, scrolling dialog content and excluded sample-data card. Inputs and excluded content must not be captured. |
| Failures | Slow reads, failed writes with draft retention and deliberate retry, unavailable service, expiry/recovery and actual offline/online. |
| Flows, journey (full capabilities) | The seeded **Release review walkthrough** flow (Overview → Settings → Billing, where Billing is a full page load), recording a new flow, Add this page/Add pinned step, reorder/remove, Open/Next/Previous step across document loads, Comment on this step, journey removal in the composer, Board filters and keyboard status changes, and **Basic** capabilities hiding all three. |
| Transfers | Complete JSON/Markdown download, import preview/mappings, explicit execution, progress and retained job recovery. Export a fixture snapshot to supply a valid import file. |

Run the automated playground checks with the ordinary browser suite:

```sh
pnpm test:browser
# after building the SDK and maintained browser fixtures:
pnpm exec playwright test tests/browser/playground.spec.ts
```

The suite uses its own loopback fixture on port 4326 and leaves a manual playground on 4327 alone. Test-owned session tokens and raw traces stay in ignored output. On hosts needing the local WebKit compatibility runtime, follow `docs/browser-runtime.md`.

Record the SDK/source revision, browser/device widths, checked states, actual automated results, visual findings and remaining limitations. A sample-host pass is UI evidence; the existing database/framework/portability and real consumer engineering gates retain their own acceptance meaning. Do not update or deploy Pronto merely to preview widget changes.

## Initial playground verification — 15 November 2026 (`ce1d5bc`)

Verified with Node 24.21.0, pnpm 10.33.0, Playwright 1.65.0 and the unchanged browser SDK 0.2.4. The working changes extend commit `123fb0b`; the containing commit completes the playground's host/build wiring, documentation and checks.

- Frozen dependency installation, `pnpm typecheck`, `pnpm lint`, `pnpm test` (126 tests), build, the eleven packed framework/HTML fixtures, `pnpm test:package` and `pnpm check:bundle` passed.
- The full browser suite passed 94 tests, including all 18 new playground checks across Chromium, Firefox and WebKit. The existing Chromium DevTools metric check was intentionally skipped on Firefox and WebKit (two skips). WebKit used the local compatibility runtime described in `docs/browser-runtime.md`.
- Automated WCAG checks covered the sample application and framed workbench. Desktop light and true 320 × 720 dark previews were inspected; browser-local draft restoration was checked across Reload example. A final Settings seed correction was verified against a freshly started manual host: its saved `h1` anchor opens without a changed-target warning.
- SDK module graph sizes remain 23,004 bytes gzip for core and 2,846 for HTTP. The existing real-host resource check passed twenty mount/destroy cycles per browser, a 120-second open-thread sample on Chromium and 30 seconds on Firefox/WebKit. Chromium measured zero listener delta after cleanup, zero closed-widget requests and six requests per 30-second open window. These bounded samples do not establish hours-long or every-device performance.

Your visual/interaction approval of the checklist remains a separate review step. Fault controls simulate backend failures; actual offline behavior needs browser offline testing. This examples-only change does not renew the four-database/twelve-combination, migration or hosted Pronto acceptance evidence, and does not update Pronto's archive or deployment. Screenshots, logs, fixture tokens and raw measurements remain in ignored local output.

## Shared SDK v0.3 UI refinement — 15 November 2026

This iteration changes the shared browser library, its neutral color contracts and host references. Both private packages are version 0.3.0. It retains the Huddle-first UI review decision; no Pronto archive, source, environment or deployment was changed by this work.

The normal installation begins with authorized speech-bubble pins and a persistent draggable dock. The dock starts on the right wall as a vertical stack: grip, plus, chat. Dragged away it becomes a horizontal pill; dropped near the left or right wall it docks again. There is no close icon; expand/collapse transitions respect reduced motion. Arrow keys move a focused grip, on and off a wall too, and Home restores the bottom-right position. The explicit `launcher: 'hidden'` integration still waits for a host opener. Programmatic `close()` pauses review and clears private rendered state while retaining the floating dock; `destroy()` removes the installation.

Typing `@` offers filtered, paged keyboard-accessible suggestions instead of a member checklist. Six named comment colors remain in stored thread/comment fields and complete transfers, but the widget no longer offers or shows them. Anonymous visitors get a stable host-issued identity and a generated display-name placeholder; an optional host callback accepts a chosen name without creating a Huddle account. Export and Import now have separate tabs, progressive filters/mappings and an explicit import preview/confirmation. Hidden-target badges use Lucide's slashed-eye icon. See [browser workflows](browser-workflows.md) and [the color contract](collaboration-contract.md).

Verified on Node 24.21.0, pnpm 10.33.0, Playwright 1.65.0 and SQLite 3.53.4:

- `pnpm typecheck`, `pnpm lint` and 131 unit tests passed, including stale directory responses, IME entry, mention limits, retained drafts and actor-bound name cleanup.
- `pnpm test:storage` passed 41 SQLite checks and 170 checks across the native PostgreSQL/MySQL/MongoDB suites and sixteen ordered database portability pairs. Colored records survive export/import; unsupported and arbitrary CSS colors are rejected.
- The packed server matrix passed all twelve Next.js/Express/Fastify × SQLite/PostgreSQL/MySQL/MongoDB combinations, including colored creates/replies, transfers, restart persistence, authorization denial and data retention after uninstall.
- The final full `pnpm test:browser` rebuilt the eleven packed framework/HTML fixtures and passed 100 tests on Chromium 158.0.8127.18, Firefox 159.0 and WebKit 27.2. Two intentional skips cover the Chromium DevTools-only metric check on Firefox/WebKit. The new flows passed accessibility checks, real downloads and CSP checks. The framing fixture explicitly allows blob downloads; script/style restrictions remain in place. Application CSP is checked before axe injects its own audit styles.
- Fresh packed browser consumers and the SQLite host consumer passed installation, declarations, SSR imports, bundling and persistence checks. Core is 29,676 bytes gzip and HTTP is 2,878, including their shared chunks, below the 75 KiB budget.
- The final resource run passed twenty mount/destroy cycles per browser and open-thread windows of 120 seconds in Chromium and thirty seconds in Firefox/WebKit. All measured six requests per thirty-second open window and zero closed-widget requests. Chromium retained 980,712 heap bytes after cleanup with zero listener delta. Firefox/WebKit do not supply comparable heap/listener metrics.

The work preserves owner commits `0307c65`, `cf8c323`, `ab77173` and `0c55906`; the containing final commit records the verified checks and final CSP-audit test correction. Earlier checks exposed an interrupted-animation listener leak, a focused-pin/hover race and blocked iframe downloads; these were corrected and the complete rebuilt browser suite rerun. Local fixture snapshots were retained in ignored operator output before refreshes. Visual approval, every-device/screen-reader testing, hours-long performance and a future paired Pronto rollout remain separate gates. Older strict v2 readers require an upgrade before enabling shared colors or importing colored feedback.

## First-visit onboarding and compact dock v0.3.1 — 15 November 2026

The browser package is 0.3.1; the host package remains 0.3.0. This verification preserves owner commit `30d121f`, which contains the main name-onboarding implementation, and covers the containing commit's final focus/dock corrections, tests and documentation. Review still happens in Huddle before any consumer refresh.

Anonymous integrations with `onDisplayNameChange` show only a compact name prompt on first expansion. Continue keeps the suggested name when blank or saves a chosen name before showing discussions. Failed saves retain the prompt and input. Completion is scoped to the integration and host-issued reviewer ID, survives reload/navigation/environment changes and does not expire with drafts. Clearing/evicting browser storage, changing identity, or a new memory-only installation can show it again. Subsequent name edits use a separate footer editor; Review details contains metadata only. The draggable collapsed dock now shows **Huddle** with the expand icon, without “Pins visible”.

- Node 24.21.0, pnpm 10.33.0 and the frozen installation passed. `pnpm typecheck`, `pnpm lint`, `pnpm test` (135 tests), `pnpm build` and `pnpm check:bundle` passed. Core is 30,255 bytes gzip, HTTP 2,878 and the standalone installer 31,639, each below the 75 KiB ceiling.
- The focused Chromium playground run passed nine checks. The rebuilt full `pnpm test:browser` passed 103 tests on Chromium 158.0.8127.18, Firefox 159.0 and WebKit 27.2, including all 27 playground checks. Two intentional skips concern Chromium-only DevTools metrics on Firefox/WebKit. WebKit used the documented local compatibility runtime.
- New checks cover standalone onboarding before discussion/directory reads, a suggested/custom name, failed-save retry, actor changes during an update, ordinary draft restoration, fifteen-day acknowledgement retention, reload, navigation, environment changes and later name editing. Automated WCAG checks include the 320 × 720 dark onboarding screen. Settled desktop light onboarding and the collapsed dock were also inspected against the running manual playground.
- `pnpm test:package` passed all nine isolated browser consumers and the SQLite host consumer, including installation, declarations, SSR imports, bundling and host persistence/retry/denial. The full browser command rebuilt the eleven packed HTML/framework fixtures. The browser consumer archive SHA-256 was `000e29f9a7024359f2034e3d9ce37562ff17546a4ebcdc085c2afd010368570f`.
- Fresh resource checks passed twenty mount/destroy cycles per browser, zero closed-widget requests over fifteen seconds and six requests per thirty-second open window. Open sampling lasted 120 seconds in Chromium and thirty seconds in Firefox/WebKit. Chromium retained 1,006,316 heap bytes after cleanup with zero listener delta; comparable Firefox/WebKit heap/listener metrics are unavailable.

Logs, screenshots, fixture identities and raw resource reports remain in ignored local output. These bounded checks do not establish hours-long performance, every screen reader/device or the owner's visual approval. Database implementations were unchanged; the four-database/twelve-combination/portability suites were not rerun for this UI patch. Pronto was not changed or deployed. [ADR 0002](decisions/0002-local-and-team-modes.md) records the approved next local-only/team-mode direction; the actual backend-free adapter and no-backend example remain unimplemented.

## Movable sidebar and simpler discussion workflows v0.3.2 — 15 November 2026

Browser SDK 0.3.2 preserves host API/storage contracts and host package 0.3.0. Source commit `514da5b` contains this iteration; the containing verification commit preserves it and records the completed checks. No Pronto source, archive or deployment was changed.

- Expanded panels now have a drag grip with the dock's pointer and Arrow-key/Shift/Home controls. Panel/dock positions persist independently, survive rerender/reload and stay inside resized viewports. The ordinary panel caps its height at 760 px to leave room for vertical movement on taller displays; onboarding retains its compact automatic height.
- **Add pinned comment** and **Add page-wide comment** open a plain composer. Target labels and captured view context no longer precede new-comment input. Long labels wrap within existing threads. Captured data still accompanies writes and exports and is deliberately inspectable under the footer's Review details → Comment context.
- Existing discussions group bordered, Lucide-icon **Find on page**, **Repin comment**, **Resolve thread**/**Reopen thread** and optional **Assign** buttons above the conversation. Assign loads the approved directory on demand. Reply follows comments/paging directly; history follows the composer. The manual refresh icon is removed; existing ten-second polling, subscription/reconnect behavior, authorization checks and draft/write recovery remain in use.

With Node 24.21.0 and pnpm 10.33.0, `pnpm typecheck`, `pnpm lint`, `pnpm test` (137 tests), the build and `pnpm check:bundle` passed. Core is 30,499 bytes gzip, HTTP 2,878 and the standalone installer 31,900, each below the 76,800-byte ceiling. The focused Chromium playground/real-host run passed all fifteen tests. The rebuilt full `pnpm test:browser` passed 109 tests across Chromium 158.0.8127.18, Firefox 159.0 and WebKit 27.2, with two intentional Chromium-only metric skips on Firefox/WebKit. WebKit used the documented local compatibility runtime.

All eleven playground cases passed in each browser, including independent dragging, keyboard movement/reset, position retention across comment composition/reload, narrow resize bounds, long-text composition without horizontal overflow, hidden-but-retained context, action placement, automatic directory loading and reply/history order. Existing real-host checks now observe timed updates without a refresh control and exercise assignment, repinning/cancellation, authorized sharing, access revocation, paging, transfers, CSP, keyboard/touch access and automated WCAG checks. Light desktop and dark 320 × 720 screenshots were inspected in Huddle; screenshot inspection does not replace the owner's visual approval.

`pnpm test:package` passed all nine isolated browser consumers and the SQLite host consumer. The full browser command rebuilt all eleven packed HTML/framework fixtures. The browser consumer archive SHA-256 was `807b524b856b0490dc9301ccbf44c89b268510a4b8f9a39ac74c76315f2f5555`. Fresh resource checks passed twenty mount/destroy cycles per browser, fifteen seconds without closed-widget requests, and six requests per thirty-second open window. Open samples lasted 120 seconds in Chromium and thirty seconds in Firefox/WebKit. Chromium retained 963,872 heap bytes after cleanup with zero listener delta; equivalent Firefox/WebKit heap/listener metrics are unavailable.

Logs, screenshots, package reports and raw measurements remain in ignored output. These samples do not establish hours-long performance or every device/screen reader. Database implementations were unchanged, so the four-database/twelve-combination/portability suites were not rerun. A consumer rollout and the approved backend-free local adapter remain separate work.
