# Send feedback where your team works

`@huddle/host/notify` has ready-made handlers for the store's `onActivity` hook. They run on your server after feedback is saved.

```ts
import {ReviewStore} from '@huddle/host';
import {combineHandlers,createGitHubIssues,createWebhook} from '@huddle/host/notify';

const notify = combineHandlers(
  createWebhook({url: process.env.SLACK_WEBHOOK_URL!,format: 'slack'}),
  createGitHubIssues({owner: 'acme',repo: 'website',token: process.env.GITHUB_TOKEN!}),
);
new ReviewStore(backend,authorize,undefined,{onActivity: notify});
```

## Webhooks

`format` is `slack`, `discord` or `json` (the default). JSON bodies hold `event`, `thread` and, for new text, `comment`. With `secret`, requests carry `X-Huddle-Signature: sha256=<hex HMAC of the body>`; compare it in constant time before trusting a request.

`kinds` selects events: `created`, `replied`, `mentioned`, `assigned`, `status`, `edited`, `deleted` and `flow`. The default is `created`, `replied`, `status` and `assigned`. Feedback text cannot ping a Slack or Discord channel.

## GitHub Issues

Each thread opens one issue with the page, selector and discussion. Replies become comments. Resolving closes the issue and reopening reopens it. Use a fine-grained token limited to one repository with read and write access to Issues.

- Sync is one-way: changes made in GitHub do not come back to Huddle.
- Issues are found again after a restart through the `huddle` label (change it with `label`) and a hidden marker, within the newest 1,000 labelled issues. Keep the label on.
- A discussion longer than 60,000 characters is cut in the issue; Huddle keeps all of it.
- Two servers handling the first events of one thread at the same moment could open two issues.
- `apiUrl` supports GitHub Enterprise Server.
- Screenshots are listed but not uploaded.

## Delivery

Each handler has a timeout (`timeoutMs`; 5 seconds for webhooks, 10 for GitHub), and the reviewer's request waits for it. A failure never undoes saved feedback, and there are no retries: it goes to `onActivityError`, or `console.error` if you set none. For guaranteed delivery, write your own `onActivity` that puts the event on a queue.
