# Contributing

No licence has been chosen yet, so please open an issue before sending code.

## Set up

Use Node 24.21.0 and pnpm 10.33.0. (The published host package supports older Node versions; the repository's tools do not.)

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox webkit
pnpm examples:playground
```

Open http://localhost:4327/playground/. The [playground](docs/ui-playground.md) runs the real widget against disposable data. Fix shared interface problems there first, before any consuming application ([ADR 0001](docs/decisions/0001-huddle-ui-dogfooding.md)).

## Check a change

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm check:bundle
pnpm test:package
pnpm test:browser
```

`tests/browser/sites.spec.ts` runs one reviewer-to-agent journey on many kinds of site. If Huddle misbehaves on a site, add the smallest page that reproduces it to that list. See also [browser setup](docs/browser-runtime.md), including WebKit on Linux, and the [server and database matrix](docs/server-matrix.md).

## Ground rules

- Keep the browser core free of framework dependencies and within 75 KiB gzipped. Load optional parts on demand.
- Local and team modes stay explicit; a failed team connection never falls back to local storage.
- Use disposable test data. Keep credentials, databases, exports and build output out of Git.
- Report what you measured, including what does not pass.

## Background

[Collaboration contract](docs/collaboration-contract.md) · [host HTTP](docs/host-http.md) · [transfers](docs/host-transfers.md) · [implementation plan](docs/implementation-plan.adoc) · [acceptance record](docs/acceptance-current.md) · [progress and open gates](docs/frontend-progress.md)
