import type * as Flows from './flows';
import type * as Transfers from './transfers';
import type * as Mentions from './mentions';
import {scriptBase} from './capture-base';
// local-embed.js is one classic script, so its build maps './chunks' here: these parts load from files beside it.
const load = <T>(name: string) => import(new URL(name,scriptBase || location.href).href) as Promise<T>;
export const loadFlows = () => load<typeof Flows>('huddle-flows.js');
export const loadTransfers = () => load<typeof Transfers>('huddle-transfers.js');
export const loadMentions = () => load<typeof Mentions>('huddle-mentions.js');
