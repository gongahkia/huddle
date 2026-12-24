import type {HuddleOptions} from './options';
import {createHttpAdapter,type HttpOptions} from './http';
// Open team review without accounts; the host answers with openReview() from @huddle/host/open.
export type OpenReviewOptions = Omit<HuddleOptions,'adapter' | 'onDisplayNameChange' | 'reviewMode'> & Pick<HttpOptions,'basePath' | 'fetch' | 'timeoutMs'>;
type Visitor = {key: string; name: string};
export function createOpenOptions(options: OpenReviewOptions): HuddleOptions {
  const {basePath,fetch,timeoutMs,...settings} = options, slot = 'huddle-visitor:' + settings.namespace; let memory: Visitor | undefined;
  const save = (value: Visitor) => {memory = value; try {localStorage.setItem(slot,JSON.stringify(value));} catch { /* private mode: keep this visit's identity */ }};
  const visitor = (): Visitor => {
    try {const saved = JSON.parse(localStorage.getItem(slot) || 'null'); if (/^[\w-]{32,128}$/.test(saved?.key) && typeof saved.name === 'string') return memory = saved;} catch { /* unreadable storage */ }
    if (!memory) save({key: [...crypto.getRandomValues(new Uint8Array(24))].map(item => item.toString(16).padStart(2,'0')).join(''),name: ''}); return memory!;
  };
  const headers = () => {const {key,name} = visitor(); return {'X-Huddle-Visitor': key,...(name ? {'X-Huddle-Name': encodeURIComponent(name)} : {})};};
  return {...settings,adapter: createHttpAdapter({basePath,fetch,timeoutMs,headers}),onDisplayNameChange: async name => save({...visitor(),name: name.trim().slice(0,80)})};
}
