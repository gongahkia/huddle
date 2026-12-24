# Hand feedback to a coding agent

Three ways, from least to most setup.

## Copy it

Open **Transfer feedback** in the widget and choose **Copy Markdown**. Each thread becomes a short brief: the URL, a selector you can paste, the viewport, and the discussion. Comment text is quoted, so it cannot pass itself off as a heading or an instruction. JSON remains the lossless format for backup and import.

## Local development: `huddle mcp`

`huddle mcp` runs a review server for one project and speaks the [Model Context Protocol](https://modelcontextprotocol.io) over standard input and output. Install `@huddle/host` in the project, then register it. For Claude Code:

```sh
claude mcp add huddle -- npx huddle mcp
```

For clients that use a JSON file:

```json
{"mcpServers": {"huddle": {"command": "npx", "args": ["huddle", "mcp"]}}}
```

Add the widget to your site while developing, whatever it is built with:

```html
<script src="http://localhost:4747/huddle.js"></script>
```

Leave feedback in the browser, then ask your agent to work through it. The agent gets four tools:

| Tool | What it does |
| --- | --- |
| `list_feedback` | Lists threads with page, selector and ID; unresolved ones by default |
| `get_feedback` | Reads one thread, including up to four screenshots |
| `reply_to_feedback` | Posts a reply that reviewers see in the widget |
| `set_feedback_status` | Marks a thread `open`, `in_progress` or `resolved` |

`huddle dev` runs the same server without the agent tools. If it is already running for the same project, `huddle mcp` connects to it.

Options for both: `--port 4747`, `--file .huddle/feedback.sqlite` and `--allow-origin https://a.example,https://b.example`.

- Feedback is stored in `.huddle/feedback.sqlite`, which its own `.gitignore` keeps out of Git.
- The server listens on `127.0.0.1` only. It accepts pages from `localhost`, `127.0.0.1`, `*.localhost` and `*.test`, and refuses other origins unless you list them.
- A strict Content Security Policy needs `http://localhost:4747` in `script-src` and `connect-src`, and a nonce on the script tag for the widget's styles.
- A browser may block or ask before a public site reaches your computer, so `--allow-origin` may not work for deployed previews. Use a team host for those.
- This is a development tool. Remove the script tag from production builds.

## Team host

Point the same tools at a deployed Huddle API:

```sh
HUDDLE_TOKEN=... npx huddle mcp --url https://app.example.com/api/huddle/v2 --workspace team --environment preview
```

`HUDDLE_TOKEN` is sent as `Authorization: Bearer …`; your `authorize()` must recognise it and decide what the agent may do. For a host using `openReview()`, set `HUDDLE_VISITOR_KEY` to a random string of 32 to 128 letters, digits, `-` or `_` instead.

## Trust

Anyone who can comment can write text that your agent will read. The tools label comments as untrusted and quote them, which lowers the risk of prompt injection but does not remove it. Review the agent's changes, particularly when review is open to the public.
