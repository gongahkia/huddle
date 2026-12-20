import {CollaborationError,type AttachmentRef,type CollaborationAdapter,type Comment,type Scope} from '../../shared/src/collaboration';
import type {CaptureOptions,Shot} from './capture';
import {icon,type Icon} from './ui';
type Draft = Omit<Shot,'capture'> & {capture?: Shot['capture']; key: string; url: string; ref?: AttachmentRef}; // pasted or chosen images carry no capture metadata
const TYPES = ['image/png','image/jpeg','image/webp'];
type Context = {
  adapter: CollaborationAdapter; scope(): Scope; call<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T>;
  layer: HTMLElement; hide(hidden: boolean): void; skip(element: Element): boolean; mask(element: Element): boolean;
  render(): void; focus(id: string): void; error(value: unknown): void; signal: AbortSignal;
};
const MAX = 6;
// Composer screenshots (capture code loads on demand), thread thumbnails and an accessible full-size viewer.
export function createAttachments(c: Context) {
  let drafts: Draft[] = [], capturing = false, menu = false, viewer: HTMLElement | undefined;
  const urls = new Map<string,Promise<string>>();
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K,text?: string,cls?: string) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node;};
  const control = (label: string,name: Icon,run: () => void,id: string) => {const node = make('button',undefined,'action quiet'); node.type = 'button'; node.id = id; node.append(icon(name),make('span',label)); node.addEventListener('click',run); return node;};
  const describe = (shot: Pick<AttachmentRef,'width' | 'height' | 'capture'>) => `${shot.width} × ${shot.height}${shot.capture ? shot.capture.method === 'display' ? ' · exact capture' : ' · page render' : ''}`;
  async function add(files: Iterable<File>) {
    for (const file of files) {
      if (drafts.length >= MAX) break;
      if (!TYPES.includes(file.type)) {c.error(new CollaborationError('validation','Attach a PNG, JPEG or WebP image.')); continue;}
      try {const bitmap = await createImageBitmap(file); drafts.push({blob: file,contentType: file.type as Draft['contentType'],width: bitmap.width,height: bitmap.height,key: crypto.randomUUID(),url: URL.createObjectURL(file)}); bitmap.close();}
      catch {c.error(new CollaborationError('validation','That image could not be read.'));}
    }
    c.render();
  }
  async function capture(method: 'dom' | 'display') {
    if (capturing || drafts.length >= MAX) return; capturing = true; c.render();
    try {
      const module = await import('./capture'), options: CaptureOptions = {layer: c.layer,hide: c.hide,skip: c.skip,mask: c.mask,signal: c.signal};
      const shot = await (method === 'dom' ? module.captureDom(options) : module.captureDisplay(options));
      if (shot) drafts.push({...shot,key: crypto.randomUUID(),url: URL.createObjectURL(shot.blob)});
    } catch (value) {if (!(value instanceof DOMException && ['NotAllowedError','AbortError'].includes(value.name))) c.error(new CollaborationError('unavailable','The screenshot could not be captured. '+(value instanceof Error ? value.message : '')));} // a declined permission prompt is not an error
    finally {capturing = false; c.render(); c.focus('huddle-attach');}
  }
  function view(src: string,label: string,detail: string,opener: HTMLElement) {
    viewer?.remove(); const dialog = make('div',undefined,'shot-viewer'), frame = make('figure'), image = make('img'), caption = make('figcaption',`${label} · ${detail}`), close = make('button',undefined,'action icon-button');
    dialog.setAttribute('role','dialog'); dialog.setAttribute('aria-modal','true'); dialog.setAttribute('aria-label',label); image.src = src; image.alt = label;
    close.type = 'button'; close.setAttribute('aria-label','Close screenshot'); close.title = 'Close screenshot'; close.append(icon('close'));
    const done = () => {dialog.remove(); viewer = undefined; if (opener.isConnected) opener.focus();};
    close.addEventListener('click',done); dialog.addEventListener('keydown',event => {if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); done();} else if (event.key === 'Tab') {event.preventDefault(); close.focus();}});
    dialog.addEventListener('click',event => {if (event.target === dialog) done();}); frame.append(image,caption); dialog.append(close,frame); c.layer.append(dialog); viewer = dialog; close.focus();
  }
  function thumb(src: Promise<string> | string,label: string,detail: string) {
    const open = make('button',undefined,'shot'), image = make('img'); open.type = 'button'; open.setAttribute('aria-label',`View ${label} (${detail})`); image.alt = ''; image.decoding = 'async';
    void Promise.resolve(src).then(url => {image.src = url; open.addEventListener('click',() => view(url,label,detail,open));},() => {open.disabled = true; open.title = 'Screenshot unavailable'; open.append(make('span','Unavailable','sr-only'));});
    open.append(image); return open;
  }
  function load(ref: AttachmentRef) {
    let url = urls.get(ref.id);
    if (!url) {
      url = c.call(async signal => {const download = await c.adapter.attachment!(c.scope(),ref.id,signal), parts: Uint8Array<ArrayBuffer>[] = []; for await (const part of download.chunks) parts.push(new Uint8Array(part)); return URL.createObjectURL(new Blob(parts,{type: ref.contentType}));});
      urls.set(ref.id,url); url.catch(() => urls.delete(ref.id));
    }
    return url;
  }
  return {
    get busy() {return capturing;},
    get pending() {return drafts.length;},
    add,
    paste(event: ClipboardEvent) {const files = [...event.clipboardData?.files || []].filter(file => file.type.startsWith('image/')); if (files.length) {event.preventDefault(); void add(files);}},
    // a plus button opens Screenshot / Attach image; pasting or dropping an image into the composer also attaches it
    composer(tools: HTMLElement,parent: HTMLElement,disabled: boolean) {
      const wrap = make('div',undefined,'attach'), toggle = make('button',undefined,'action icon-button'), off = disabled || capturing || drafts.length >= MAX;
      toggle.type = 'button'; toggle.id = 'huddle-attach'; toggle.setAttribute('aria-label','Add screenshot or image'); toggle.title = 'Add screenshot or image'; toggle.setAttribute('aria-expanded',String(menu)); toggle.setAttribute('aria-controls','huddle-attach-menu'); toggle.append(icon('plus')); toggle.disabled = off;
      toggle.addEventListener('click',() => {menu = !menu; c.render(); c.focus(menu ? 'huddle-capture-dom' : 'huddle-attach');}); wrap.append(toggle);
      if (menu) {
        const list = make('div',undefined,'attach-menu'), file = make('input'), dom = control(capturing ? 'Capturing…' : 'Screenshot','camera',() => {menu = false; void capture('dom');},'huddle-capture-dom'), pick = control('Attach image','image',() => file.click(),'huddle-attach-image');
        list.id = 'huddle-attach-menu'; file.type = 'file'; file.accept = TYPES.join(','); file.multiple = true; file.hidden = true; file.addEventListener('change',() => {menu = false; void add(file.files || []);});
        dom.title = 'Render the page or an area in the browser. Some content, like video, may be omitted.'; pick.title = 'Choose an image. You can also paste or drop one into the comment.'; dom.disabled = pick.disabled = off;
        list.addEventListener('keydown',event => {if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); menu = false; c.render(); c.focus('huddle-attach');}}); list.append(dom,pick,file); wrap.append(list);
      }
      tools.append(wrap);
      if (drafts.length) {const group = make('div',undefined,'shots');
        const list = make('ul',undefined,'shot-list');
        drafts.forEach((draft,index) => {
          const item = make('li'), label = `Screenshot ${index + 1}`, remove = make('button',undefined,'action icon-button');
          remove.type = 'button'; remove.id = 'huddle-remove-shot-'+index; remove.setAttribute('aria-label',`Remove ${label}`); remove.title = `Remove ${label}`; remove.disabled = disabled; remove.append(icon('close'));
          remove.addEventListener('click',() => {URL.revokeObjectURL(draft.url); drafts = drafts.filter(item => item !== draft); c.render(); c.focus('huddle-attach');});
          item.append(thumb(draft.url,label,describe(draft)),remove); list.append(item);
        });
        group.append(list,make('small',`${drafts.length} of ${MAX} attached. Only these pixels are uploaded, when you post.`,'muted')); parent.append(group);
      }
    },
    thumbnails(parent: HTMLElement,comment: Comment) {
      if (!comment.attachments?.length || !c.adapter.attachment) return;
      const list = make('ul',undefined,'shot-list'); comment.attachments.forEach((ref,index) => {const item = make('li'); item.append(thumb(load(ref),`Screenshot ${index + 1} from ${comment.author.name}`,describe(ref))); list.append(item);}); parent.append(list);
    },
    // Upload once per draft so a retried post reuses the same staged attachment IDs.
    async upload(): Promise<string[]> {
      for (const draft of drafts) if (!draft.ref) {const bytes = new Uint8Array(await draft.blob.arrayBuffer()); draft.ref = await c.call(signal => c.adapter.uploadAttachment!(c.scope(),{contentType: draft.contentType,width: draft.width,height: draft.height,capture: draft.capture,chunks: (async function*() {yield bytes;})()},signal));}
      return drafts.map(draft => draft.ref!.id);
    },
    clear() {for (const draft of drafts) URL.revokeObjectURL(draft.url); drafts = []; menu = false; viewer?.remove(); viewer = undefined;},
    destroy() {this.clear(); for (const url of urls.values()) void url.then(URL.revokeObjectURL,() => {}); urls.clear();},
  };
}
