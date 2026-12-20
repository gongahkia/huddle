import {REACTIONS,type CollaborationAdapter,type Comment,type CommentFormat,type Detail,type ReactionEmoji,type Scope,type SearchHit,type Thread,type V3Capability} from '../../shared/src/collaboration';
import {renderRichText} from './rich-text';
import {excerpt,type Icon} from './ui';
// ADR 0003 part A widget controls: edit/delete own comments, reactions, markdown-lite composer and search
type Make = <K extends keyof HTMLElementTagNameMap>(tag: K,text?: string,cls?: string) => HTMLElementTagNameMap[K];
export type CommentUiDeps = {
  adapter: CollaborationAdapter; scope(): Scope; call<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T>;
  actor(): string | undefined; can(name: V3Capability): boolean; epoch(): number; signal(): AbortSignal;
  el: Make; action(label: string,name: Icon,run: () => void,compact?: boolean,cls?: string): HTMLButtonElement; button(text: string,run: () => void,cls?: string): HTMLButtonElement;
  applied(detail: Detail): Promise<void>; open(thread: Thread): void; render(): void; focus(id: string): void; error(value: unknown): void; status(text: string): void;
};
const names: Record<ReactionEmoji,string> = {'👍':'Thumbs up','👎':'Thumbs down','❤️':'Heart','🎉':'Celebrate','😄':'Smile','😕':'Confused','👀':'Eyes','🚀':'Rocket'};
const id = (prefix: string,value: string) => `huddle-${prefix}-${encodeURIComponent(value)}`;
export function createCommentUi(d: CommentUiDeps) {
  let editing: {id: string; body: string} | undefined, confirming: string | undefined, picker: string | undefined, pending = false;
  let query = '', applied = '', hits: SearchHit[] = [], next: string | null = null, pages: (string | undefined)[] = [], current: string | undefined, searching = false;
  const keys = new Map<string,string>(), keyFor = (payload: unknown) => {const k = JSON.stringify(payload); let v = keys.get(k); if (!v) {v = crypto.randomUUID(); keys.set(k,v);} return v;};
  const rich = () => d.can('richText'), format = (): CommentFormat | undefined => rich() ? 'markdown-lite' : undefined;
  async function run(payload: unknown,change: (key: string,signal: AbortSignal) => Promise<Detail>,done: () => void,focus?: string) {
    if (pending) return; pending = true; const stamp = d.epoch(); d.render();
    try {const result = await d.call(signal => change(keyFor(payload),signal)); if (stamp !== d.epoch()) return; keys.delete(JSON.stringify(payload)); done(); await d.applied(result);}
    catch (value) {if (stamp === d.epoch()) d.error(value);}
    finally {if (stamp === d.epoch()) {pending = false; d.render(); if (focus) d.focus(focus);}}
  }
  function body(comment: Comment): HTMLElement {return comment.format === 'markdown-lite' ? renderRichText(comment.body) : d.el('p',comment.body);}
  function reactions(article: HTMLElement,comment: Comment,thread: string) {
    if (!d.can('reactions') || !d.adapter.react) return;
    const bar = d.el('div',undefined,'reactions'); bar.setAttribute('role','group'); bar.setAttribute('aria-label','Reactions');
    const toggle = (emoji: ReactionEmoji,on: boolean,focus: string) => {const payload = {thread,comment: comment.id,emoji,on}; void run(payload,(key,signal) => d.adapter.react!(d.scope(),thread,comment.id,{idempotencyKey: key,emoji,on},signal),() => {picker = undefined;},focus);};
    for (const item of comment.reactions ?? []) {
      const node = d.button(`${item.emoji} ${item.count}`,() => toggle(item.emoji,!item.reacted,node.id),'reaction'); node.id = id('reaction-'+REACTIONS.indexOf(item.emoji),comment.id);
      node.setAttribute('aria-pressed',String(item.reacted)); node.setAttribute('aria-label',`${names[item.emoji]}: ${item.count}${item.reacted ? ', including you' : ''}`); node.disabled ||= pending; bar.append(node);
    }
    const add = d.action('Add reaction','react',() => {picker = picker === comment.id ? undefined : comment.id; d.render(); d.focus(picker ? id('pick-0',comment.id) : add.id);}); add.id = id('add-reaction',comment.id);
    add.setAttribute('aria-expanded',String(picker === comment.id)); add.setAttribute('aria-controls',id('picker',comment.id)); add.disabled ||= pending; bar.append(add); article.append(bar);
    if (picker !== comment.id) return;
    const menu = d.el('div',undefined,'reaction-picker'); menu.id = id('picker',comment.id); menu.setAttribute('role','group'); menu.setAttribute('aria-label','Choose a reaction');
    menu.addEventListener('keydown',event => {if (event.key === 'Escape') {event.stopPropagation(); picker = undefined; d.render(); d.focus(add.id);}},{signal: d.signal()});
    for (const [index,emoji] of REACTIONS.entries()) {
      const mine = !!comment.reactions?.some(item => item.emoji === emoji && item.reacted), node = d.button(emoji,() => toggle(emoji,!mine,add.id),'reaction');
      node.id = id('pick-'+index,comment.id); node.setAttribute('aria-label',names[emoji]); node.setAttribute('aria-pressed',String(mine)); node.title = names[emoji]; node.disabled ||= pending; menu.append(node);
    }
    article.append(menu);
  }
  // live formatting: a mirror under a transparent textarea styles the markdown as you type; the textarea keeps native editing, caret and accessibility
  function live(area: HTMLTextAreaElement) {
    if (!rich()) return;
    const editor = d.el('div',undefined,'editor'), mirror = d.el('div',undefined,'mirror'), hint = d.el('small','Markdown: **bold**, *italic*, `code`, [link](https://…), - lists','sr-only'); mirror.setAttribute('aria-hidden','true'); hint.id = area.id+'-hint'; area.setAttribute('aria-describedby',hint.id); area.before(editor); editor.append(mirror,area); editor.after(hint);
    const mark = (text: string) => d.el('span',text,'md'), paint = () => {
      const text = area.value, out: Node[] = []; let last = 0;
      for (const match of text.matchAll(/\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)/g)) {
        out.push(document.createTextNode(text.slice(last,match.index))); last = match.index + match[0].length;
        if (match[1] !== undefined) out.push(mark('**'),d.el('span',match[1],'b'),mark('**')); else if (match[2] !== undefined) out.push(mark('*'),d.el('span',match[2],'i'),mark('*')); else if (match[3] !== undefined) out.push(mark('`'),d.el('span',match[3],'code'),mark('`')); else out.push(mark('['),d.el('span',match[4],'link'),mark(`](${match[5]})`));
      }
      out.push(document.createTextNode(text.slice(last)+'\n')); mirror.replaceChildren(...out); mirror.scrollTop = area.scrollTop;
    };
    paint(); area.addEventListener('input',paint,{signal: d.signal()}); area.addEventListener('scroll',() => {mirror.scrollTop = area.scrollTop;},{signal: d.signal()});
  }
  return {
    format,
    reset() {editing = undefined; confirming = picker = undefined; pending = false; query = applied = ''; hits = []; next = null; pages = []; current = undefined; keys.clear();},
    comment(article: HTMLElement,comment: Comment,thread: string) {
      article.id = id('comment',comment.id); article.tabIndex = -1; const head = d.el('div',undefined,'row comment-head'); head.append(d.el('h3',comment.author.name)); article.append(head);
      const time = d.el('time',new Date(comment.createdAt).toLocaleString()); time.dateTime = comment.createdAt;
      if (comment.deletedAt) {article.classList.add('deleted'); article.append(d.el('p','Comment deleted','muted'),time); return;}
      if (comment.editedAt) {const marker = d.el('small','edited','edited'); marker.title = 'Edited '+new Date(comment.editedAt).toLocaleString(); head.append(marker);}
      const own = comment.author.id === d.actor() || d.can('moderation');
      if (editing?.id === comment.id) {
        const form = d.el('form',undefined,'edit-form'), label = d.el('label','Edit comment'), area = d.el('textarea'); area.id = id('edit',comment.id); label.htmlFor = area.id; area.maxLength = 3000; area.required = true; area.value = editing.body;
        area.addEventListener('input',() => {if (editing) editing.body = area.value;},{signal: d.signal()});
        area.addEventListener('keydown',event => {if (event.key === 'Escape') {event.stopPropagation(); editing = undefined; d.render(); d.focus(id('edit-button',comment.id));}},{signal: d.signal()});
        const save = d.el('button',pending ? 'Saving…' : 'Save edit','primary'); save.type = 'submit'; save.disabled = pending;
        const actions = d.el('div',undefined,'row'); actions.append(save,d.button('Cancel edit',() => {editing = undefined; d.render(); d.focus(id('edit-button',comment.id));}));
        form.append(label,area,actions); live(area); form.addEventListener('submit',event => {
          event.preventDefault(); const text = editing?.body ?? ''; if (!text.trim()) return;
          const payload = {thread,comment: comment.id,body: text,format: format()};
          void run(payload,(key,signal) => d.adapter.editComment!(d.scope(),thread,comment.id,{idempotencyKey: key,body: text,format: format()},signal),() => {editing = undefined; d.status('Comment updated.');},id('edit-button',comment.id));
        },{signal: d.signal()});
        article.append(form,time); return;
      }
      article.append(body(comment));
      if (comment.mentions.length) article.append(d.el('small',`Mentions: ${comment.mentions.map(item => item.name).join(', ')}`));
      article.append(time);
      if (own && d.can('editing') && d.adapter.editComment && d.adapter.deleteComment) {
        const tools = d.el('div',undefined,'row comment-tools');
        const edit = d.action('Edit comment','edit',() => {editing = {id: comment.id,body: comment.body}; confirming = undefined; d.render(); d.focus(id('edit',comment.id));}); edit.id = id('edit-button',comment.id);
        const remove = d.action('Delete comment','trash',() => {confirming = comment.id; d.render(); d.focus(id('confirm-delete',comment.id));}); remove.id = id('delete-button',comment.id);
        edit.disabled ||= pending; remove.disabled ||= pending; tools.append(edit,remove); head.append(tools);
        if (confirming === comment.id) {
          const box = d.el('div',undefined,'confirm'); box.setAttribute('role','alertdialog'); box.setAttribute('aria-label','Delete comment'); box.append(d.el('p','Delete this comment? Its text stays in thread history.'));
          const yes = d.button('Delete',() => void run({thread,comment: comment.id,delete: true},(key,signal) => d.adapter.deleteComment!(d.scope(),thread,comment.id,{idempotencyKey: key},signal),() => {confirming = undefined; d.status('Comment deleted.');},id('comment',comment.id)),'danger');
          yes.id = id('confirm-delete',comment.id); yes.disabled ||= pending;
          const no = d.button('Keep comment',() => {confirming = undefined; d.render(); d.focus(remove.id);}); no.id = id('keep',comment.id);
          box.addEventListener('keydown',event => {if (event.key === 'Escape') {event.stopPropagation(); confirming = undefined; d.render(); d.focus(remove.id);}},{signal: d.signal()});
          const row = d.el('div',undefined,'row'); row.append(yes,no); box.append(row); article.append(box);
        }
      }
      reactions(article,comment,thread);
    },
    composer(area: HTMLTextAreaElement) {live(area);},
    search(bar: HTMLElement,content: HTMLElement): boolean {
      if (!d.can('search') || !d.adapter.search) return false;
      const form = d.el('form',undefined,query ? 'search filled' : 'search'), label = d.el('label','Search comments','sr-only'), field = d.el('input'); field.id = 'huddle-search'; label.htmlFor = field.id; field.type = 'search'; field.placeholder = 'Search comments'; field.value = query; field.maxLength = 500;
      field.addEventListener('input',() => {query = field.value; form.classList.toggle('filled',!!query);},{signal: d.signal()});
      const go = d.action('Search','search',() => {}); go.type = 'submit'; go.id = 'huddle-search-submit'; go.title = 'Search (Ctrl F or ⌘F)'; go.disabled = searching; go.addEventListener('click',event => {if (!field.value.trim()) {event.preventDefault(); field.focus();}},{signal: d.signal()}); // collapsed: the icon opens the field
      form.setAttribute('role','search'); form.append(go,label,field); bar.append(form);
      const load = async (cursor: string | undefined) => {
        const text = query.trim(); if (!text) {applied = ''; hits = []; d.render(); return;}
        searching = true; const stamp = d.epoch(); d.render();
        try {const page = await d.call(signal => d.adapter.search!(d.scope(),{text,cursor,limit: 20},signal)); if (stamp !== d.epoch()) return; if (applied !== text) pages = []; applied = text; current = cursor; hits = page.items; next = page.nextCursor; d.status(`${hits.length}${next ? '+' : ''} search ${hits.length === 1 ? 'result' : 'results'}.`);}
        catch (value) {if (stamp === d.epoch()) d.error(value);}
        finally {if (stamp === d.epoch()) {searching = false; d.render();}}
      };
      form.addEventListener('submit',event => {event.preventDefault(); pages = []; void load(undefined);},{signal: d.signal()});
      if (!applied) return false;
      const heading = d.el('div',undefined,'row between list-heading'); heading.append(d.el('h3',`Results for “${excerpt(applied,60)}”`),d.button('Clear search',() => {query = applied = ''; hits = []; pages = []; d.render(); d.focus('huddle-search');},'quiet')); content.append(heading);
      for (const hit of hits) {
        const card = d.button('',() => d.open(hit.thread),'thread search-hit'); card.id = id('hit',hit.thread.id+':'+(hit.commentId ?? ''));
        card.append(d.el('strong',hit.thread.anchor.label),d.el('p',hit.snippet,'thread-excerpt'),d.el('small',`${hit.thread.page} · ${hit.thread.status === 'resolved' ? 'Resolved' : 'Open'}`)); content.append(card);
      }
      if (!hits.length) content.append(d.el('p',searching ? 'Searching…' : 'No matching comments.','muted'));
      if (pages.length) content.append(d.button('Previous results',() => {const previous = pages.pop(); void load(previous);}));
      if (next) content.append(d.button('More results',() => {pages.push(current); void load(next!);}));
      return true;
    },
  };
}
