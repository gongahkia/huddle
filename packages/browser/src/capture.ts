import type {AttachmentRef} from '../../shared/src/collaboration';
// Lazily loaded screenshot capture (ADR 0003). Only encoded pixels leave this module; no DOM, text or URLs are uploaded.
export type Shot = {blob: Blob; width: number; height: number; contentType: AttachmentRef['contentType']; capture: NonNullable<AttachmentRef['capture']>};
export type CaptureOptions = {
  layer: HTMLElement; // Huddle's own shadow-root layer for the region picker
  hide(hidden: boolean): void; // hides Huddle's UI while pixels are taken
  skip(element: Element): boolean; // Huddle's own UI: omitted entirely
  mask(element: Element): boolean; // host-excluded content: replaced by a neutral block
  signal: AbortSignal;
};
type Rect = {x: number; y: number; width: number; height: number};
const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const MASK = '#9ca3af';

// Drag to choose an area; Enter or the button captures the visible viewport; Escape cancels.
export function selectRegion(layer: HTMLElement,signal: AbortSignal): Promise<Rect | null> {
  return new Promise(resolve => {
    const overlay = document.createElement('div'), box = document.createElement('div'), bar = document.createElement('div'), text = document.createElement('p'), whole = document.createElement('button'), cancel = document.createElement('button');
    overlay.className = 'capture-overlay'; overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true'); overlay.setAttribute('aria-label','Choose screenshot area'); box.className = 'capture-box'; box.hidden = true; bar.className = 'capture-bar';
    text.textContent = 'Drag to select an area, or capture the visible page. Escape cancels.'; whole.type = cancel.type = 'button'; whole.textContent = 'Capture visible page'; cancel.textContent = 'Cancel';
    bar.append(text,whole,cancel); overlay.append(box,bar); layer.append(overlay); whole.focus();
    let start: {x: number; y: number} | undefined, done = false;
    const viewport = (): Rect => ({x: 0,y: 0,width: innerWidth,height: innerHeight});
    const finish = (value: Rect | null) => {if (done) return; done = true; overlay.remove(); signal.removeEventListener('abort',abort); resolve(value);};
    const abort = () => finish(null); signal.addEventListener('abort',abort,{once: true});
    const rect = (event: PointerEvent): Rect => ({x: Math.max(0,Math.min(start!.x,event.clientX)),y: Math.max(0,Math.min(start!.y,event.clientY)),width: Math.abs(event.clientX - start!.x),height: Math.abs(event.clientY - start!.y)});
    overlay.addEventListener('pointerdown',event => {if (bar.contains(event.target as Node)) return; start = {x: event.clientX,y: event.clientY}; overlay.setPointerCapture(event.pointerId); box.hidden = false; Object.assign(box.style,{left: `${start.x}px`,top: `${start.y}px`,width: '0px',height: '0px'});});
    overlay.addEventListener('pointermove',event => {if (!start) return; const r = rect(event); Object.assign(box.style,{left: `${r.x}px`,top: `${r.y}px`,width: `${r.width}px`,height: `${r.height}px`});});
    overlay.addEventListener('pointerup',event => {if (!start) return; const r = rect(event); start = undefined; if (r.width >= 8 && r.height >= 8) finish(r); else box.hidden = true;});
    overlay.addEventListener('keydown',event => {if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); finish(null);}});
    whole.addEventListener('click',() => finish(viewport())); cancel.addEventListener('click',() => finish(null));
  });
}

async function encode(canvas: HTMLCanvasElement): Promise<{blob: Blob; contentType: Shot['contentType']}> {
  const as = (type: string,quality?: number) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve,type,quality));
  let blob = await as('image/png'); // sharpest; fall back to lossy encodings for large captures
  if (blob && blob.size > 1536 * 1024) {const lossy = await as('image/webp',.9); blob = lossy?.type === 'image/webp' && lossy.size < blob.size ? lossy : await as('image/jpeg',.88) || blob;}
  if (!blob || !['image/png','image/jpeg','image/webp'].includes(blob.type)) throw new Error('This browser could not encode the screenshot.');
  return {blob,contentType: blob.type as Shot['contentType']};
}
async function shot(canvas: HTMLCanvasElement,method: 'dom' | 'display',region: Rect | undefined): Promise<Shot> {
  const {blob,contentType} = await encode(canvas), unit = (v: number,size: number) => Math.max(0,Math.min(1,v / Math.max(1,size)));
  return {blob,contentType,width: canvas.width,height: canvas.height,capture: {method,viewport: {width: innerWidth,height: innerHeight},devicePixelRatio: Math.min(16,devicePixelRatio || 1),...(region ? {region: {x: unit(region.x,innerWidth),y: unit(region.y,innerHeight),width: unit(region.width,innerWidth),height: unit(region.height,innerHeight)}} : {})}};
}

// DOM render: clone the live document into an SVG foreignObject and rasterize it. Approximate by design; see docs/attachments.md.
function cssText(sheet: CSSStyleSheet): string {try {return [...sheet.cssRules].map(rule => rule.cssText).join('\n');} catch {return '';}} // cross-origin sheets are unreadable
function dataUrl(source: CanvasImageSource,width: number,height: number): string | undefined {
  try {const canvas = document.createElement('canvas'); canvas.width = Math.max(1,Math.round(width)); canvas.height = Math.max(1,Math.round(height)); canvas.getContext('2d')!.drawImage(source,0,0,canvas.width,canvas.height); return canvas.toDataURL();}
  catch {return undefined;} // tainted by cross-origin pixels
}
const restyle = (node: Element,el: Element,extra: string) => {(node as HTMLElement).style.cssText = `${(el as HTMLElement).style?.cssText || ''};${extra}`;}; // CSSOM, not a style attribute, so a strict host CSP (style-src-attr) is respected
function block(el: Element,label: string): Element {
  const node = el.cloneNode(false) as HTMLElement, r = el.getBoundingClientRect(); node.removeAttribute('src'); node.removeAttribute('srcset');
  restyle(node,el,`display:inline-block;box-sizing:border-box;width:${r.width}px;height:${r.height}px;background:${MASK};color:transparent;overflow:hidden`); node.setAttribute('aria-label',label); return node;
}
async function cloneNode(node: Node,options: CaptureOptions,depth: number): Promise<Node | null> {
  if (node.nodeType === Node.TEXT_NODE) return node.cloneNode();
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element, tag = el.localName;
  if (['script','noscript','template'].includes(tag) || options.skip(el)) return null;
  if (options.mask(el)) return block(el,'Excluded content');
  if (tag === 'link') {const sheet = (el as HTMLLinkElement).sheet; if (!sheet) return null; const style = document.createElement('style'); style.textContent = cssText(sheet); return style;}
  const r = el.getBoundingClientRect();
  if (tag === 'canvas' || tag === 'video' || tag === 'img') {
    const media = el as HTMLImageElement & HTMLVideoElement, ready = tag === 'canvas' || (tag === 'img' ? media.complete && media.naturalWidth > 0 : media.readyState >= 2);
    const src = ready && r.width && r.height ? dataUrl(media,r.width * devicePixelRatio,r.height * devicePixelRatio) : undefined; if (!src) return block(el,'Content unavailable to the DOM renderer');
    const img = document.createElement('img'); for (const {name,value} of el.attributes) if (!['src','srcset','sizes','poster','style'].includes(name)) img.setAttribute(name,value); img.setAttribute('src',src); restyle(img,el,`width:${r.width}px;height:${r.height}px`); return img;
  }
  if (tag === 'iframe' || tag === 'frame') {
    let inner: Document | null = null; try {inner = (el as HTMLIFrameElement).contentDocument;} catch { /* cross-origin */ }
    if (!inner?.documentElement || depth >= 2 || !r.width || !r.height) return block(el,'Embedded content');
    const canvas = await render(inner,{x: 0,y: 0,width: inner.documentElement.clientWidth,height: inner.documentElement.clientHeight},options,depth + 1), img = document.createElement('img');
    img.setAttribute('src',canvas.toDataURL()); img.setAttribute('class',el.getAttribute('class') || ''); restyle(img,el,`width:${r.width}px;height:${r.height}px;border:${getComputedStyle(el).border}`); return img;
  }
  const copy = el.cloneNode(false) as Element;
  if (tag === 'input') {const input = el as HTMLInputElement; copy.removeAttribute('value'); if (['checkbox','radio'].includes(input.type)) copy.toggleAttribute('checked',input.checked); else if (input.type !== 'password') copy.setAttribute('placeholder',input.placeholder);} // typed values are never captured
  if (tag === 'textarea') return copy;
  if (tag === 'option') copy.toggleAttribute('selected',(el as HTMLOptionElement).selected);
  const children: Node[] = [];
  const root = el.shadowRoot; // open shadow roots are flattened; their styles are no longer scoped
  if (root) {
    for (const sheet of root.adoptedStyleSheets) {const style = document.createElement('style'); style.textContent = cssText(sheet); children.push(style);}
    for (const child of root.childNodes) {
      if (child.nodeType === 1 && (child as Element).localName === 'slot') {const assigned = (child as HTMLSlotElement).assignedNodes({flatten: true}); for (const item of assigned.length ? assigned : [...child.childNodes]) {const cloned = await cloneNode(item,options,depth); if (cloned) children.push(cloned);}}
      else {const cloned = await cloneNode(child,options,depth); if (cloned) children.push(cloned);}
    }
  } else for (const child of el.childNodes) {const cloned = await cloneNode(child,options,depth); if (cloned) children.push(cloned);}
  copy.append(...children); return copy;
}
async function render(doc: Document,region: Rect,options: CaptureOptions,depth = 0): Promise<HTMLCanvasElement> {
  const win = doc.defaultView!, root = await cloneNode(doc.documentElement,options,depth) as HTMLElement, width = doc.documentElement.clientWidth, height = doc.documentElement.clientHeight, scale = Math.min(2,devicePixelRatio || 1);
  for (const sheet of doc.adoptedStyleSheets) {const style = document.createElement('style'); style.textContent = cssText(sheet); root.querySelector('head')?.append(style);}
  restyle(root,root,`margin-left:${-win.scrollX}px !important;margin-top:${-win.scrollY}px !important`); // fixed elements stay put; flow content scrolls
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${new XMLSerializer().serializeToString(root)}</foreignObject></svg>`;
  const image = new Image(); image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await image.decode();
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d')!; canvas.width = Math.max(1,Math.round(region.width * scale)); canvas.height = Math.max(1,Math.round(region.height * scale));
  const backdrop = [doc.documentElement,doc.body].map(item => item ? getComputedStyle(item).backgroundColor : '').find(value => value && !/transparent|rgba\([^)]*,\s*0\)/.test(value)); context.fillStyle = backdrop || '#fff'; context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(image,region.x * scale,region.y * scale,region.width * scale,region.height * scale,0,0,canvas.width,canvas.height); return canvas;
}
export async function captureDom(options: CaptureOptions): Promise<Shot | null> {
  const region = await selectRegion(options.layer,options.signal); if (!region) return null; options.signal.throwIfAborted();
  return shot(await render(document,region,options),'dom',region.width === innerWidth && region.height === innerHeight ? undefined : region);
}

// Exact capture: the browser's screen-capture permission is requested every time and the stream is stopped after one frame.
export async function captureDisplay(options: CaptureOptions): Promise<Shot | null> {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Exact capture is unavailable in this browser. Use Screenshot instead.');
  const stream = await navigator.mediaDevices.getDisplayMedia({video: {displaySurface: 'browser'},audio: false,preferCurrentTab: true,selfBrowserSurface: 'include'} as DisplayMediaStreamOptions);
  try {
    const region = await selectRegion(options.layer,options.signal); if (!region) return null;
    const video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = stream; await video.play();
    const masks = [...document.querySelectorAll('body *')].slice(0,5000).filter(el => !options.skip(el) && options.mask(el) && !(el.parentElement && options.mask(el.parentElement))).map(el => el.getBoundingClientRect());
    options.hide(true); await frame(); await new Promise(resolve => setTimeout(resolve,150));
    const source = document.createElement('canvas'); source.width = video.videoWidth; source.height = video.videoHeight; source.getContext('2d')!.drawImage(video,0,0); options.hide(false);
    const surface = (stream.getVideoTracks()[0]?.getSettings() as {displaySurface?: string}).displaySurface;
    if ((surface && surface !== 'browser') || Math.abs(video.videoWidth / Math.max(1,video.videoHeight) - innerWidth / innerHeight) > .05) throw new Error('Share this browser tab to use exact capture; other screens and windows are not accepted.'); // pixels must map to this page
    const scale = video.videoWidth / innerWidth, canvas = document.createElement('canvas'), context = canvas.getContext('2d')!;
    canvas.width = Math.max(1,Math.round(region.width * scale)); canvas.height = Math.max(1,Math.round(region.height * scale)); context.drawImage(source,region.x * scale,region.y * scale,canvas.width,canvas.height,0,0,canvas.width,canvas.height);
    context.fillStyle = MASK; for (const m of masks) context.fillRect((m.left - region.x) * scale,(m.top - region.y) * scale,m.width * scale,m.height * scale); // host exclusions stay private in exact pixels too
    return shot(canvas,'display',region.width === innerWidth && region.height === innerHeight ? undefined : region);
  } finally {options.hide(false); for (const track of stream.getTracks()) track.stop();}
}
