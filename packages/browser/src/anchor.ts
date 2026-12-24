import type {Anchor} from '@huddle/shared';

// Adapted from Pronto's feedback anchor engine. See NOTICE.
export type AnchorState = 'ok' | 'relocated' | 'changed' | 'missing' | 'hidden' | 'ambiguous';
export type ResolvedAnchor = {element: Element | null; state: AnchorState};
const controls = 'button,a[href],input,textarea,select,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"]';
const textual = 'label,h1,h2,h3,h4,h5,h6,p,li,td,th,img,figcaption,blockquote';
const clean = (v: string) => v.trim().replace(/\s+/g, ' ').slice(0, 120);
const quote = (v: string) => `"${v.replace(/["\\\n\r]/g, c => `\\${c.charCodeAt(0).toString(16)} `)}"`;
export function labelFor(el: Element): string {
  return clean(el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('placeholder') || el.textContent || el.tagName) || 'Page element';
}
export function stableKey(el: Element): string | null {
  for (const attr of ['data-huddle-id', 'data-feedback-id', 'data-testid']) {
    const value = el.getAttribute(attr); if (value) return `[${attr}=${quote(value)}]`;
  }
  if (el.id && !/^(:|«|radix-|headlessui-|react-aria|__)/.test(el.id) && !/[:«»]/.test(el.id)) return `[id=${quote(el.id)}]`;
  return null;
}
export function selectorFor(el: Element): string {
  const parts: string[] = [];
  for (let node: Element | null = el, depth = 0; node && depth < 40; node = node.parentElement, depth++) {
    const stable = stableKey(node);
    if (stable && (node.getRootNode() as ParentNode).querySelectorAll(stable).length === 1) {parts.unshift(stable); break;} // unique within its document or shadow root
    const tag = node.tagName.toLowerCase();
    if (tag === 'body' || tag === 'html') {parts.unshift(tag); break;}
    const parent = node.parentElement || node.parentNode as ParentNode | null, peers = parent ? [...parent.children].filter(p => p.tagName === node!.tagName) : [node];
    parts.unshift(`${tag}:nth-of-type(${peers.indexOf(node) + 1})`);
  }
  const selector = parts.join(' > ');
  return selector.length <= 1800 ? selector : ''; // Invalid overlong paths must not silently target elsewhere.
}
export function pickTarget(el: Element): Element {return el.closest(controls) || el.closest('[data-huddle-id],[data-feedback-id]') || el.closest(textual) || el;}
function contextFor(el: Element): string {
  for (let parent = el.parentElement, i = 0; parent && i < 4; parent = parent.parentElement, i++) {
    if (parent.matches('body,html')) break;
    const key = stableKey(parent);
    const heading = parent.querySelector('h1,h2,h3,h4,h5,h6');
    if (key || parent.getAttribute('aria-label') || heading) return clean([key, parent.getAttribute('aria-label'), heading?.textContent].filter(Boolean).join(' '));
  }
  return '';
}
export function pageAnchor(): Anchor {return {kind: 'page', selector: 'body', label: 'This page', quote: '', x: .95, y: .05};}
// Selector paths from the mounting document through same-origin iframes, then through open shadow roots (ADR 0003).
export function pathOf(el: Element, top: Window = window): {frames?: string[]; shadowHosts?: string[]} | null {
  const shadowHosts: string[] = [], frames: string[] = [];
  let root = el.getRootNode();
  for (let depth = 0; root.nodeType === 11 && 'host' in root; depth++) {if (depth >= 16) return null; const shadowHost = (root as ShadowRoot).host, selector = selectorFor(shadowHost); if (!selector) return null; shadowHosts.unshift(selector); root = shadowHost.getRootNode();}
  for (let win: Window | null = (root as Document).defaultView, depth = 0; win && win !== top; win = win.parent === win ? null : win.parent, depth++) {
    const frame = win.frameElement; if (!frame) break; if (depth >= 16 || frame.getRootNode() !== frame.ownerDocument) return null; // frames inside shadow roots are unsupported
    const selector = selectorFor(frame); if (!selector) return null; frames.unshift(selector);
  }
  return {...(frames.length ? {frames} : {}), ...(shadowHosts.length ? {shadowHosts} : {})};
}
// The document inside a frame, or null. WebKit reports a page error for every cross-origin contentDocument read, so rule those out by address first.
export function frameDocument(frame: HTMLIFrameElement): Document | null {
  try {const src = frame.srcdoc ? '' : frame.getAttribute('src'), url = new URL(src || 'about:blank', frame.baseURI); return /^https?:$/.test(url.protocol) && url.origin !== location.origin ? null : frame.contentDocument;} catch {return null;}
}
export function scopeFor(anchor: Pick<Anchor, 'frames' | 'shadowHosts'>, doc: Document = document): Document | ShadowRoot | null {
  let root: Document | ShadowRoot = doc;
  const one = (selector: string) => {try {const all = root.querySelectorAll(selector); return all.length === 1 ? all[0] : null;} catch {return null;}};
  for (const selector of anchor.frames || []) {const frame = one(selector); const inner: Document | null = frame && /^i?frame$/i.test(frame.tagName) ? frameDocument(frame as HTMLIFrameElement) : null; if (!inner) return null; root = inner;}
  for (const selector of anchor.shadowHosts || []) {const host = one(selector); if (!host?.shadowRoot) return null; root = host.shadowRoot;}
  return root;
}
// Elements Huddle cannot look inside: canvas/media, cross-origin frames and likely closed shadow hosts get region pins.
export function opaque(el: Element): boolean {
  if (/^(canvas|video|embed|object)$/i.test(el.tagName)) return true;
  if (/^i?frame$/i.test(el.tagName)) return !frameDocument(el as HTMLIFrameElement);
  return el.tagName.includes('-') && !el.shadowRoot && !el.childElementCount && el.getBoundingClientRect().width > 0; // heuristic: closed shadow roots are not observable
}
export function regionAnchor(el: Element, rect: {x: number; y: number; width: number; height: number}, top: Window = window): Anchor | null {
  const path = pathOf(el, top); if (!path) return null;
  const unit = (v: number) => Math.max(0, Math.min(1, v));
  const x = unit(rect.x), y = unit(rect.y);
  return {...buildAnchor(el, {x, y}), ...path, kind: 'region', region: {width: Math.min(1 - x, unit(rect.width)), height: Math.min(1 - y, unit(rect.height))}};
}
// A rect in the mounting window's viewport, plus the visible clip through every enclosing frame.
export function viewportRect(el: Element, top: Window = window) {
  const r = el.getBoundingClientRect(); let left = r.left, upper = r.top, clip = {left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity};
  for (let win: Window | null = el.ownerDocument.defaultView, depth = 0; win && win !== top && depth < 16; win = win.parent === win ? null : win.parent, depth++) {
    const frame = win.frameElement; if (!frame) break; const f = frame.getBoundingClientRect(), x = f.left + frame.clientLeft, y = f.top + frame.clientTop;
    left += x; upper += y; clip = {left: Math.max(clip.left + x, x), top: Math.max(clip.top + y, y), right: Math.min(clip.right + x, x + frame.clientWidth), bottom: Math.min(clip.bottom + y, y + frame.clientHeight)};
  }
  return {left, top: upper, width: r.width, height: r.height, clip};
}
export function sameOriginFrames(doc: Document, depth = 0): Window[] {
  const result: Window[] = []; if (depth > 4) return result;
  for (const frame of doc.querySelectorAll('iframe,frame')) {const inner = frameDocument(frame as HTMLIFrameElement); if (inner?.defaultView) result.push(inner.defaultView, ...sameOriginFrames(inner, depth + 1));}
  return result;
}
export function buildAnchor(el: Element, details: {quote?: string; x: number; y: number}): Anchor {
  return {kind: 'element', selector: selectorFor(el), label: labelFor(el), tag: el.tagName.toLowerCase(),
    stableKey: stableKey(el) || undefined, context: contextFor(el), quote: (details.quote || '').slice(0, 300),
    x: Math.max(0, Math.min(1, details.x)), y: Math.max(0, Math.min(1, details.y)),
    viewport: {width: el.ownerDocument.defaultView?.innerWidth || 0, height: el.ownerDocument.defaultView?.innerHeight || 0}};
}
const visible = (el: Element) => {const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[hidden],[inert]');};
const excluded = (el: Element) => !!el.closest('[data-huddle-root],[data-feedback-ui]');
export function resolveAnchor(anchor: Anchor, top: Document = document): ResolvedAnchor {
  if (anchor.kind === 'page') return {element: top.body, state: 'ok'};
  const doc = scopeFor(anchor, top); if (!doc) return {element: null, state: 'missing'};
  if (anchor.kind === 'region' && /^(body|html)$/.test(anchor.selector)) {const body = doc.nodeType === 9 ? (doc as Document).body : null; return {element: body, state: body ? 'ok' : 'missing'};}
  let direct: Element | null = null;
  try {const all = doc.querySelectorAll(anchor.selector); if (all.length === 1) direct = all[0];} catch { /* malformed import */ }
  if (direct && (excluded(direct) || (anchor.tag && direct.tagName.toLowerCase() !== anchor.tag))) direct = null;
  const matching = (e: Element) => !excluded(e) && labelFor(e) === anchor.label && (!anchor.context || contextFor(e) === anchor.context);
  if (anchor.stableKey) {
    try {const stable = doc.querySelectorAll(anchor.stableKey);
      if (stable.length === 1 && matching(stable[0])) return {element: stable[0], state: visible(stable[0]) ? (stable[0] === direct ? 'ok' : 'relocated') : 'hidden'};
    } catch { /* malformed import */ }
  }
  let matches: Element[] = [];
  try {matches = [...doc.querySelectorAll(anchor.tag || '*')].filter(matching);} catch { /* malformed tag */ }
  if (matches.length > 1) return {element: null, state: 'ambiguous'};
  if (matches.length === 1) return {element: matches[0], state: visible(matches[0]) ? (matches[0] === direct ? 'ok' : 'relocated') : 'hidden'};
  if (direct) return {element: direct, state: visible(direct) ? 'changed' : 'hidden'};
  return {element: null, state: 'missing'};
}
export const anchorWarnings: Record<AnchorState, string> = {
  ok: '', relocated: 'The target moved. Check this pin.', changed: 'The target changed. Reattach this pin if needed.',
  missing: 'Target missing. Open the original view or reattach this pin.', hidden: 'Target is currently hidden.', ambiguous: 'Several targets match. Reattach this pin to avoid pointing to the wrong element.',
};
