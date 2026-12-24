# Huddle

**Review any site, built with any framework, and hand the feedback straight to your coding agent.**

Click an element on a running website and leave a comment. Your agent gets the page, the exact selector, the viewport and the discussion, then replies and resolves it in the same thread.

![A comment pinned to a price on a demo shop, with its discussion open beside the page](docs/assets/huddle.png)

- **Any site.** One script tag. No framework needed; helpers exist for React, Preact, Vue, Svelte, Solid, Angular and Astro.
- **Agent-ready.** An MCP server lets an agent read, answer and resolve feedback. Or copy it as Markdown.
- **Your data.** Feedback stays in the browser, in a local file, or in your own database. There is no Huddle service or account.

> **Status:** not published to npm yet, and no licence has been chosen, so reuse is not granted. Build from source as shown below.

## Try it

```sh
pnpm install --frozen-lockfile
pnpm build && pnpm examples
```

Open http://localhost:4320/demo/, press **+** and click anything.

## Use it with an agent

With `@huddle/host` installed in your project (see [installing](#installing)):

```sh
claude mcp add huddle -- npx huddle mcp
```

```html
<!-- in your local site, during development -->
<script src="http://localhost:4747/huddle.js"></script>
```

Leave a few comments, then ask your agent to work through the feedback. [Other agents, options and security](docs/agents.md).

## Pick a setup

| | Where feedback lives | What you set up |
| --- | --- | --- |
| [Local](docs/local-review.md) | One browser | One script tag or `mount()` |
| [With an agent](docs/agents.md) | A file in your project | One command and one script tag |
| [Team](packages/host/README.md) | Your Postgres, MySQL, SQLite, MongoDB, S3 bucket or Git branch | `npx huddle init`, on Next.js, Express or Fastify |

For a team, `npx huddle init` writes the server and browser files. Choose `--access open` to let anyone who can reach the site review without logging in, or `--access app` to connect your existing login. Compare the [storage options](docs/storage-options.md), and send feedback to [Slack, Discord, a webhook or GitHub Issues](docs/notifications.md).

## Installing

Until the packages are published, pack them from this repository and install the archives in your project:

```sh
pnpm build
pnpm --dir packages/host pack --pack-destination ../../output/packages
pnpm --dir packages/browser pack --pack-destination ../../output/packages
```

`npx huddle` works only after `@huddle/host` is installed. The `huddle` package on npm is an unrelated project.

## Good to know

- `@huddle/host` needs Node 22.13 or later. The widget is tested in Chromium, Firefox and WebKit.
- The widget is at most 75 KiB gzipped, checked on every build.
- Input values are never captured. Closed shadow roots, canvas contents and cross-origin frames can only be pinned as areas.
- Removing Huddle leaves your stored feedback intact.

[Browser package](packages/browser/README.md) · [Host package](packages/host/README.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)
