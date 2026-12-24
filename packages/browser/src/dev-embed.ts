import {mount} from './index';
import {createOpenOptions} from './open';
// Served by `huddle dev` and `huddle mcp` as /huddle.js: one script tag puts the widget on any local site.
const script = document.currentScript as HTMLScriptElement | null, base = script?.src ? new URL(script.src).origin : '';
if (base) {
  const run = () => {try {mount(createOpenOptions({namespace: 'huddle-dev',workspace: 'local',environment: 'dev',release: script!.dataset.release,styleNonce: script!.nonce || undefined,fetch: (path,init) => fetch(new URL(String(path),base),{...init,credentials: 'omit'})}));} catch (error) {console.warn('Huddle could not start:',error instanceof Error ? error.message : 'Invalid installation.');}};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',run,{once: true}); else run();
}
