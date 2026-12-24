import {createHmac} from 'node:crypto';
import type {ActivityEvent,Comment,Thread} from '../../shared/src/collaboration';
import type {ActivityContext} from '../../shared/src/store/activity';
import {commentMarkdown,threadHeading} from '../../shared/src/markdown';
// Ready-made onActivity handlers. They run after commit with a short timeout; a failure never affects saved feedback.
export type ActivityHandler = (event: ActivityEvent,context: ActivityContext) => Promise<void>;
export type NotifyKind = ActivityEvent['kind'];
type Common = {kinds?: NotifyKind[]; timeoutMs?: number; fetch?: typeof fetch};
export type WebhookOptions = Common & {url: string; format?: 'json' | 'slack' | 'discord'; secret?: string}; // secret signs JSON bodies: X-Huddle-Signature: sha256=<hex hmac>
export type GitHubIssuesOptions = Common & {owner: string; repo: string; token: string; label?: string; apiUrl?: string};
const verbs: Record<NotifyKind,string> = {created: 'left feedback',replied: 'replied',mentioned: 'mentioned someone',assigned: 'assigned feedback',status: 'changed the status',edited: 'edited a comment',deleted: 'deleted a comment',flow: 'updated a flow'};
const short = (value: string,limit: number) => {const flat = value.replace(/\s+/g,' ').trim(); return flat.length > limit ? flat.slice(0,limit - 1) + '…' : flat;};
const statusText = (thread: Thread) => thread.status === 'resolved' ? 'resolved this' : thread.status === 'in_progress' ? 'started work on this' : 'reopened this';
function endpoint(value: string,label: string) {const url = new URL(value); if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw new Error(`Use an HTTPS ${label} URL.`); return url;}
const latestBy = (event: ActivityEvent,comments: Comment[]) => comments.filter(item => item.author.id === event.actor.id && !item.deletedAt).at(-1);

export function combineHandlers(...handlers: ActivityHandler[]): ActivityHandler {
  return async (event,context) => {
    const failed = (await Promise.allSettled(handlers.map(run => run(event,context)))).filter(item => item.status === 'rejected').map(item => item.reason);
    if (failed.length) throw failed.length === 1 ? failed[0] : new AggregateError(failed,'Several notifications failed.');
  };
}
export function createWebhook(options: WebhookOptions): ActivityHandler {
  const url = endpoint(options.url,'webhook'), {format = 'json',kinds = ['created','replied','status','assigned'],timeoutMs = 5000} = options, send = options.fetch ?? fetch;
  if (!['json','slack','discord'].includes(format)) throw new Error('Webhook format must be json, slack or discord.');
  return async (event,context) => {
    if (!kinds.includes(event.kind)) return;
    const found = await context.thread(), thread = found?.thread, comment = found && latestBy(event,found.comments), verb = event.kind === 'status' && thread ? statusText(thread) : verbs[event.kind];
    let body: unknown;
    if (format === 'json') body = {event,...(thread ? {thread} : {}),...(comment && ['created','replied','edited'].includes(event.kind) ? {comment} : {})};
    else {
      const slack = format === 'slack', safe = (value: string,limit: number) => slack ? short(value,limit).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') : short(value,limit).replace(/[\\*_~`|[\]<>@#]/g,'\\$&');
      const where = thread ? `${safe(thread.anchor.label,80)} on ${safe(thread.page,200)}` : '', quoted = comment && ['created','replied','mentioned'].includes(event.kind) ? `\n> ${safe(comment.body,500)}` : '';
      const text = `${slack ? `*${safe(event.actor.name,80)}*` : `**${safe(event.actor.name,80)}**`} ${verb}${where ? `: ${where}` : ''}${quoted}${thread ? `\n${slack ? `<${thread.pageUrl.replace(/[|<>]/g,encodeURIComponent)}|Open page>` : `<${thread.pageUrl}>`}` : ''}`;
      body = slack ? {text} : {content: text.slice(0,2000),allowed_mentions: {parse: []}}; // feedback text can never ping a channel
    }
    const payload = JSON.stringify(body), response = await send(url,{method: 'POST',body: payload,redirect: 'error',signal: AbortSignal.timeout(timeoutMs),headers: {'Content-Type': 'application/json',...(options.secret ? {'X-Huddle-Signature': 'sha256=' + createHmac('sha256',options.secret).update(payload).digest('hex')} : {})}});
    await response.body?.cancel(); if (!response.ok) throw new Error(`The webhook answered ${response.status}.`);
  };
}
// One issue per thread: replies become comments; resolving closes and reopening reopens it. One-way, Huddle to GitHub.
export function createGitHubIssues(options: GitHubIssuesOptions): ActivityHandler {
  const {owner,repo,token,label = 'huddle',timeoutMs = 10000,kinds = ['created','replied','status']} = options, send = options.fetch ?? fetch, base = endpoint(options.apiUrl ?? 'https://api.github.com','GitHub API').href.replace(/\/$/,''), known = new Map<string,number>(), queue = new Map<string,Promise<void>>();
  if (![owner,repo].every(value => /^[\w.-]+$/.test(value)) || !token) throw new Error('Supply the GitHub owner, repo and token.');
  const marker = (id: string) => `<!-- huddle-thread:${encodeURIComponent(id).replaceAll('-','%2D')} -->`; // "--" cannot appear inside an HTML comment
  const discussion = (value: string) => {const safe = value.replace(/@(?=\w)/g,'@\u200b'); return safe.length > 60000 ? safe.slice(0,60000) + '…\n\nThe rest is in Huddle.\n\n' : safe;}; // GitHub refuses bodies over 65,536 characters
  async function call<T>(method: string,path: string,signal: AbortSignal,body?: unknown): Promise<T> {
    const response = await send(`${base}/repos/${owner}/${repo}${path}`,{method,signal,redirect: 'error',headers: {Accept: 'application/vnd.github+json',Authorization: `Bearer ${token}`,'User-Agent': 'huddle','X-GitHub-Api-Version': '2022-11-28',...(body ? {'Content-Type': 'application/json'} : {})},body: body ? JSON.stringify(body) : undefined});
    if (!response.ok) {await response.body?.cancel(); throw new Error(`GitHub answered ${response.status} for ${method} ${path.split('?')[0]}.`);} return await response.json() as T;
  }
  async function find(id: string,signal: AbortSignal): Promise<number | undefined> {
    if (known.has(id)) return known.get(id);
    for (let page = 1; page <= 10; page++) { // the newest 1,000 labelled issues
      const items = await call<{number: number; body: string | null}[]>('GET',`/issues?labels=${encodeURIComponent(label)}&state=all&per_page=100&page=${page}`,signal), hit = items.find(item => item.body?.includes(marker(id)));
      if (hit) {known.set(id,hit.number); return hit.number;} if (items.length < 100) return undefined;
    }
    return undefined;
  }
  const handle: ActivityHandler = async (event,context) => {
    const found = await context.thread(); if (!found || !found.comments.length) return;
    const {thread,comments} = found, signal = AbortSignal.timeout(timeoutMs); let number = await find(thread.id,signal);
    if (number === undefined) {
      const issue = await call<{number: number}>('POST','/issues',signal,{title: `Feedback: ${short(comments[0].body || thread.anchor.label,100)}`,labels: [label],body: `${discussion(`${threadHeading(thread)}${comments.map(commentMarkdown).join('')}`)}${marker(thread.id)}\n`}); // zero-width space: feedback text never notifies GitHub users
      number = issue.number; if (known.size >= 1000) known.delete(known.keys().next().value!); known.set(thread.id,number);
    } else if (event.kind === 'replied') {const comment = latestBy(event,comments); if (comment) await call('POST',`/issues/${number}/comments`,signal,{body: discussion(commentMarkdown(comment))});}
    if (event.kind === 'status') await call('PATCH',`/issues/${number}`,signal,thread.status === 'resolved' ? {state: 'closed',state_reason: 'completed'} : {state: 'open'});
  };
  return async (event,context) => { // one event at a time per thread, so a quick reply cannot open a second issue
    const id = event.threadId; if (!kinds.includes(event.kind) || !id) return;
    const run = (queue.get(id) ?? Promise.resolve()).catch(() => {}).then(() => handle(event,context)); queue.set(id,run);
    try {await run;} finally {if (queue.get(id) === run) queue.delete(id);}
  };
}
