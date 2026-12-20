import type * as Capture from './capture';
import {scriptBase} from './capture-base';
// local-embed.js is one classic script, so its build maps './capture' here: capture loads on demand from huddle-capture.js beside it.
let loaded: Promise<typeof Capture> | undefined;
const load = () => loaded ??= (import(new URL('huddle-capture.js',scriptBase || location.href).href) as Promise<typeof Capture>).catch(value => {loaded = undefined; throw value;}); // a failed load may be retried
export const captureDom: typeof Capture.captureDom = options => load().then(module => module.captureDom(options));
export const captureDisplay: typeof Capture.captureDisplay = options => load().then(module => module.captureDisplay(options));
