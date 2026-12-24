import type {Anchor,Comment,Flow,Thread} from './collaboration';
// Readable feedback for people and coding agents; JSON stays the lossless format. User text is quoted, so it cannot leave its block.
const line = (value: unknown) => String(value ?? '').replace(/\s+/g,' ').trim();
const plain = (text: string) => text.replace(/[\\[]|<(?=[a-z/!?])|&(?=#?\w+;)/gi,'\\$&'); // no live HTML, entities or disguised links
const text = (value: unknown) => plain(line(value)).replace(/[*_`#|]/g,'\\$&');
export const code = (value: unknown) => {const body = line(value), fence = '`'.repeat(Math.max(0,...(body.match(/`+/g) || []).map(run => run.length)) + 1), pad = /^`|`$/.test(body) ? ' ' : ''; return fence + pad + body + pad + fence;}; // verbatim, so selectors can be pasted
export const count = (n: number,noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const quote = (body: string) => body.split(/\r\n?|\n/).map(row => ('> ' + plain(row)).trimEnd()).join('\n');
const states = {open: 'Open',in_progress: 'In progress',resolved: 'Resolved'};
function target(anchor: Anchor): string[] {
  if (anchor.kind === 'page') return [];
  const inside = [...(anchor.frames || []).map(item => `iframe ${code(item)}`),...(anchor.shadowHosts || []).map(item => `shadow root of ${code(item)}`)];
  return [`${anchor.kind === 'region' ? 'Area of' : 'Element'}: ${code(anchor.selector)}${anchor.tag ? ` (${text(anchor.tag)})` : ''}`,inside.length ? `Inside: ${inside.join(', then ')}` : '',anchor.quote ? `Selected text: ${code(anchor.quote)}` : '',anchor.context ? `Near: ${code(anchor.context)}` : '',anchor.viewport ? `Viewport: ${anchor.viewport.width} × ${anchor.viewport.height}` : ''];
}
export function threadHeading(thread: Thread): string {
  const details = [`URL: ${code(thread.pageUrl)}`,...target(thread.anchor),thread.release ? `Release: ${code(thread.release)}` : '',thread.assignee ? `Assignee: ${text(thread.assignee.name)}` : '',thread.viewContext ? `App state: ${code(JSON.stringify(thread.viewContext))}` : '',
    thread.journey?.length ? `Steps before: ${thread.journey.map(step => step.action === 'click' ? `clicked ${code(step.label)}` : `opened ${code(step.page)}`).join(' → ')}` : '',`Environment: ${code(thread.environment)}`,`Thread: ${code(thread.id)}`];
  return `## ${states[thread.status]}: ${thread.anchor.kind === 'page' ? 'whole page' : `“${text(thread.anchor.label)}”`} on ${text(thread.page)}\n\n${details.filter(Boolean).map(item => '- ' + item).join('\n')}\n\n`;
}
export function commentMarkdown(comment: Comment): string {
  const shots = (comment.attachments || []).map(item => `Screenshot ${code(item.id)} (${item.width} × ${item.height})\n\n`).join('');
  return `**${text(comment.author.name)}** · ${line(comment.createdAt)}${comment.editedAt ? ' · edited' : ''}\n\n${comment.deletedAt ? `Deleted: ${line(comment.deletedAt)}` : quote(comment.body)}\n\n${shots}`;
}
export function flowMarkdown(flow: Flow): string {
  return `## Flow: ${text(flow.name)}\n\n${flow.description ? quote(flow.description) + '\n\n' : ''}- Status: ${states[flow.status]}\n- Flow: ${code(flow.id)}\n\n${flow.steps.map((step,index) => `${index + 1}. ${text(step.title)}: ${code(step.pageUrl)}${step.threadId ? ` (thread ${code(step.threadId)})` : ''}`).join('\n')}\n\n`;
}
