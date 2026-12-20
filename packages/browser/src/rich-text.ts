// markdown-lite (ADR 0003): bold, italic, inline code, code blocks, links and lists.
// Source text is parsed to a fixed node tree and rendered with DOM APIs; HTML is never interpreted.
export type Inline = {t: 'text' | 'code'; v: string} | {t: 'strong' | 'em'; c: Inline[]} | {t: 'a'; href: string; c: Inline[]};
export type Block = {t: 'p'; c: Inline[]} | {t: 'pre'; v: string} | {t: 'ul' | 'ol'; items: Inline[][]};
const LIMIT = 200000; // parse steps per comment; beyond it the remainder stays literal text
export function safeHref(value: string): string | undefined {
  try {const url = new URL(value); if (['http:','https:','mailto:'].includes(url.protocol) && !url.username && !url.password) return url.href;} catch { /* not an absolute URL */ }
  return undefined;
}
// sticky patterns with bounded spans keep adversarial input linear-ish (no re-slicing, no unbounded lazy scans)
const CODE = /`([^`\n]{1,1000})`/y, STRONG = /(\*\*|__)(?=\S)([\s\S]{0,1000}?\S)\1/y, EM = /([*_])(?=[^\s*_])([^\n]{0,1000}?[^\s\\])?\1/y, LINK = /\[([^\]\n]{1,500})\]\(([^)\s]{1,2000})\)/y;
const at = (pattern: RegExp,source: string,index: number) => {pattern.lastIndex = index; return pattern.exec(source);};
export function parseInline(source: string,budget = {n: LIMIT},depth = 0): Inline[] {
  const out: Inline[] = []; let text = '', i = 0;
  const flush = () => {if (text) {out.push({t: 'text',v: text}); text = '';}};
  while (i < source.length) {
    const char = source[i]; let match: RegExpExecArray | null;
    if (--budget.n < 0 || depth > 4) {text += source.slice(i); break;}
    if (char === '\\' && /[\\`*_[\]()-]/.test(source[i + 1] ?? '')) {text += source[i + 1]; i += 2; continue;}
    if (char === '`' && (match = at(CODE,source,i))) {flush(); out.push({t: 'code',v: match[1]}); i += match[0].length; continue;}
    if ((char === '*' || char === '_') && (match = at(STRONG,source,i))) {flush(); out.push({t: 'strong',c: parseInline(match[2],budget,depth + 1)}); i += match[0].length; continue;}
    if ((char === '*' || char === '_') && (char === '*' || !/\w/.test(source[i - 1] ?? '')) && (match = at(EM,source,i)) && (char === '*' || !/\w/.test(source[i + match[0].length] ?? ''))) {
      flush(); out.push({t: 'em',c: parseInline(match[0].slice(1,-1),budget,depth + 1)}); i += match[0].length; continue;
    }
    if (char === '[' && (match = at(LINK,source,i))) {
      const href = safeHref(match[2]);
      if (href) {flush(); out.push({t: 'a',href,c: parseInline(match[1],budget,depth + 1)}); i += match[0].length; continue;}
    }
    text += char; i++;
  }
  flush(); return out;
}
export function parse(source: string): Block[] {
  const blocks: Block[] = [], lines = source.replace(/\r\n?/g,'\n').split('\n'), budget = {n: LIMIT}; let paragraph: string[] = [];
  const end = () => {if (paragraph.length) {blocks.push({t: 'p',c: parseInline(paragraph.join('\n'),budget)}); paragraph = [];}};
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      end(); const code: string[] = []; index++;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) code.push(lines[index++]);
      blocks.push({t: 'pre',v: code.join('\n')}); continue;
    }
    const item = line.match(/^\s*(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/);
    if (item) {
      end(); const kind = item[1] ? 'ul' : 'ol', items: Inline[][] = [parseInline(item[3],budget)];
      while (index + 1 < lines.length) {const next = lines[index + 1].match(/^\s*(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/); if (!next || (next[1] ? 'ul' : 'ol') !== kind) break; items.push(parseInline(next[3],budget)); index++;}
      blocks.push({t: kind,items}); continue;
    }
    if (!line.trim()) end(); else paragraph.push(line);
  }
  end(); return blocks;
}
function inline(nodes: Inline[],parent: Node) {
  for (const node of nodes) {
    if (node.t === 'text') {parent.appendChild(document.createTextNode(node.v)); continue;}
    const element = document.createElement(node.t);
    if ('v' in node) element.textContent = node.v;
    else {
      if ('href' in node) {const link = element as HTMLAnchorElement; link.href = node.href; link.target = '_blank'; link.rel = 'noopener noreferrer nofollow';}
      inline(node.c,element);
    }
    parent.appendChild(element);
  }
}
export function renderRichText(source: string): HTMLElement {
  const root = document.createElement('div'); root.className = 'rich';
  for (const block of parse(source)) {
    if (block.t === 'pre') {const pre = document.createElement('pre'), code = document.createElement('code'); code.textContent = block.v; pre.append(code); root.append(pre);}
    else if (block.t === 'p') {const p = document.createElement('p'); inline(block.c,p); root.append(p);}
    else {const list = document.createElement(block.t); for (const item of block.items) {const li = document.createElement('li'); inline(item,li); list.append(li);} root.append(list);}
  }
  return root;
}
