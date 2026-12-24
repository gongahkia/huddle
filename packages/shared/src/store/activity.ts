import type {ActivityEvent,Attribution,Comment,Identity,Thread} from '../collaboration';
export type ActivityContext = {thread(): Promise<{thread: Thread; comments: Comment[]} | undefined>}; // reads committed feedback for trusted host code; comments are the latest 50, oldest first
export type ActivityOptions = {
  onActivity?: (event: ActivityEvent,context: ActivityContext) => void | Promise<void>; // called after commit; never rolls back feedback
  onActivityError?: (error: unknown,event: ActivityEvent) => void; // defaults to console.error
};
export function recipients(actor: Identity,...people: (Attribution | null | undefined)[]): Identity[] {
  const seen = new Map<string,Identity>();
  for (const person of people) if (person && person.id !== actor.id && !seen.has(person.id)) seen.set(person.id,{id: person.id,name: person.name});
  return [...seen.values()];
}
export const participants = (thread: Thread,...extra: (Attribution | null)[]) => [thread.createdBy,thread.assignee,...extra];
export async function announce(options: ActivityOptions,events: ActivityEvent[],contextFor: (event: ActivityEvent) => ActivityContext) {
  if (!options.onActivity) return;
  for (const event of events) {
    try {await options.onActivity(structuredClone(event),contextFor(event));}
    catch (error) {try {(options.onActivityError ?? ((value: unknown) => console.error('Huddle activity hook failed',value)))(error,event);} catch { /* reporting must not fail a committed mutation */ }}
  }
}
// bounded snippet around the first case-insensitive match; source text is untrusted and rendered as text
export function snippet(text: string,needle: string,limit = 160): string | undefined {
  const flat = text.replace(/\s+/g,' ').trim(), at = flat.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return undefined;
  const start = Math.max(0,Math.min(at - Math.floor((limit - needle.length) / 2),flat.length - limit)), end = Math.min(flat.length,start + limit);
  return (start > 0 ? '…' : '') + flat.slice(start,end) + (end < flat.length ? '…' : '');
}
export const tombstone = (comment: Comment,now: string): Comment => {const {format: _format,attachments: _attachments,reactions: _reactions,...rest} = comment; return {...rest,body: '',mentions: [],deletedAt: now};};
