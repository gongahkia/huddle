# @huddle/browser

Private, framework-independent embedded review library. Choose backend-free local review with IndexedDB, or team review through your application's access policy, backend and database. The host can allow open review without interactive sign-in or require its existing login; Huddle creates no accounts. It does not require a separately deployed Huddle product service.

```ts
import {mount} from '@huddle/browser';
import {createHttpAdapter} from '@huddle/browser/http';

const review = mount({
  adapter: createHttpAdapter({basePath: '/api/huddle/v2',
    headers: () => ({'x-csrf-token': applicationCsrfToken})}),
  namespace: 'my-application', workspace: 'internal-team', environment: 'preview',
});
review.open();
// during application teardown:
review.destroy();
```

`applicationCsrfToken` comes from the host. The server must resolve a stable host-issued reviewer identity (anonymous visitor or signed-in user), authorize each requested scope and derive authorship; client workspace/environment IDs are not authorization. See the included [host HTTP guide](./dist/docs/host-http.md), [host package reference](./dist/docs/host-package.md), [neutral contracts](./dist/docs/collaboration-contract.md), [HTTP specification](./dist/docs/schema/huddle.http.v2.openapi.json) and [transfer guide](./dist/docs/host-transfers.md). The reference host package has Next.js, Express and Fastify integrations plus PostgreSQL, MySQL, SQLite and MongoDB storage implementations. Custom adapters can implement the same contracts without the HTTP helper.

Optional helpers are exported from `/react`, `/preact`, `/vue`, `/svelte`, `/solid`, `/angular` and `/astro`. Framework peers are optional and external to the core. React/Next.js and Preact use `useHuddle(optionsOrNull)`. Vue uses `useHuddle(optionsRefGetterOrObject)`. Svelte/SvelteKit use the `huddle` action: `<div use:huddle={options}>`. Solid uses `createHuddle(optionsGetter)`. Angular uses `injectHuddle(optionsGetter)` in a component field/constructor. Astro uses `installHuddle(optionsOrGetterOrNull)` from a processed layout browser script; it follows ClientRouter lifecycle events and returns `destroy()`.

Imports are SSR-safe. Mount after hydration, using a persistent root owner across page transitions. Helpers mount in browser lifecycle callbacks and clean up their own widgets. Keep callback/adapter references stable across renders. Set helper options to null to disable. A second helper owner is rejected; direct `mount` with identical options returns the existing instance. Conflicting installations throw. Context environment/release updates preserve the widget; environment changes require fresh host authorization. Serve the entire `dist/` directory, including shared chunks, for direct ES module use. The installer script is standalone.

The controller provides `open()`, `collapse()`, `close()`, `updateContext({environment,release})` and `destroy()`. The default starts active and collapsed, with a persistent draggable dock and authorized pins. There is no close icon. Use `launcher: 'hidden'` with your own opening button to retain an initially inactive installation. `open()` starts review or expands its sidebar. `collapse()` hides the sidebar while keeping pins, drafts and authorized live updates active; clicking a pin expands its discussion. `close()` ends review, clears rendered private data and stops updates while retaining the floating dock; `destroy()` removes it. `data-huddle-open` marks active review, including a collapsed sidebar or pin picker, so a host can coordinate refreshes; `data-huddle-collapsed` identifies the collapsed state. Hover or focus a pin for a bounded comment preview; Escape dismisses the preview before collapsing the sidebar. The header uses named icon buttons, and **Review details** in the footer reveals workspace/environment metadata. `styleNonce` supports host CSP. Styling is isolated in Shadow DOM with documented CSS variables.

Only pathname enters the default page identity. Query/hash retention is explicit via `allowedQueryParameters` and `includeHash`; `pageIdentity` receives the sanitized URL. Use `excludeElement`, `redact` and bounded JSON `viewContext` hooks to control captured context. Input values are not captured. Inaccessible frame contents, closed shadow roots and canvas internals are unsupported; stored context does not reconstruct application state.

Both expanded panel and compact dock have draggable grips with Arrow-key/Shift/Home movement and separate saved positions bounded to the viewport. New pinned/page-wide comments show a plain composer. Existing threads group Find on page, Repin comment, Resolve thread and optional Assign above the conversation; replies precede history. Captured technical context is available under Review details. Updates use the existing automatic polling/subscription lifecycle, without a manual refresh icon.

The embedded panel offers replaceable thread/reply/history pages, host-approved directory lookup and deliberate export/import preview/execute/resume. No management application is needed. `exportEnvironments` suggests selectable environment IDs, which the host still authorizes. `transferLimits` bounds browser upload/download assembly (defaults 32 MiB / 64 MiB; maxima 64 MiB / 1 GiB). Interrupted downloads are not offered as complete JSON. A failed write retains its request key without automatic replay. Authentication expiry clears private rendered state and defers sign-in to the host.

`persistence: 'memory'` or `'disabled'` avoids local draft storage; the default local store is bounded and actor/scope/page isolated, with expiry and memory fallback. It stores drafts and retry descriptors, never tokens or uploaded files. `requestTimeoutMs` defaults to 15 seconds; `onError` can report failures to host diagnostics. See [browser workflows and theme tokens](./dist/docs/browser-workflows.md) for limits, privacy, focus and transfer details.

This package is private and not published. See NOTICE for provenance and licensing status.

UI icons use named imports from [Lucide](https://lucide.dev/guide/lucide) 1.73.0. Selected icons and their SVG renderer are bundled into the SDK, so core consumers need no additional icon package or framework runtime. See [LICENSE-LUCIDE](./LICENSE-LUCIDE) for the included notices.

Type `@` for searchable keyboard-accessible mention suggestions. The widget no longer offers or shows comment colors; stored `color` fields from the `commentColors` capability are still preserved in exports and imports. Thread cards show a face generated from the reviewer's ID (no network request); pass `avatarUrl(person) => url | undefined` to use real profile images from your host instead. `onDisplayNameChange(name, signal)` enables a compact first-visit name prompt before loading feedback. Continue accepts the suggested host-issued name when blank or delegates a chosen name to the host. Completion is remembered per integration/reviewer in the selected browser storage; the footer opens a separate name editor afterward. The host owns the stable reviewer ID, generated name, validation and session refresh. Huddle supplies no accounts. The collapsed dock is a pill: a **Huddle** drag handle (six grip dots on hover), **Add pinned comment** and a chat icon with the open-thread count.

For team review without accounts, pass `createOpenOptions({namespace, workspace, environment})` from `@huddle/browser/open` to `mount`; the host pairs it with `openReview()` from `@huddle/host/open`.

For local-only review, import `createLocalOptions` from `@huddle/browser/local` and pass `createLocalOptions({namespace:'my-site-review'})` to `mount` or any framework helper. No API/account/database service is connected. The same UI stores feedback in this browser and offers complete JSON/Markdown plus Copy Markdown for agents. See [local/team installation and storage limits](./dist/docs/local-review.md) and [ADR 0002](./dist/docs/decisions/0002-local-and-team-modes.md). The optional local module bundles @noble/hashes 2.4.0; its MIT notice is included in [LICENSE-NOBLE](./LICENSE-NOBLE). The packed `dist/embed.js` and `dist/local-embed.js` installers provide explicit team and local script paths.
