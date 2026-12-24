import {createHash} from 'node:crypto';
import {CollaborationError,type Capabilities,type Identity,type Scope} from '../../shared/src/collaboration';
import type {Authorization} from '../../shared/src/store/store';
// Open review: anyone who can reach the page can review, without an account. Pair with createOpenOptions from @huddle/browser/open.
// The browser keeps a random secret; its hash is the reviewer ID, so nobody can post as another visitor without that secret. Names are labels only.
export type OpenReviewOptions = {origin: string; workspace: string; environments: string[]; capabilities?: Partial<Capabilities>};
const adjectives = ['Curious','Sunny','Kind','Brave','Quiet','Clever','Gentle','Merry','Calm','Bright','Happy','Swift','Witty','Cozy','Lively','Patient'];
const animals = ['Otter','Panda','Robin','Fox','Koala','Badger','Heron','Dolphin','Finch','Rabbit','Owl','Lynx','Gecko','Penguin','Capybara','Turtle'];
export function visitorIdentity(headers: Headers): Identity {
  const token = headers.get('X-Huddle-Visitor') || ''; if (!/^[\w-]{32,128}$/.test(token)) throw new CollaborationError('unauthenticated','This review session has no visitor key. Reload the page.');
  const hash = createHash('sha256').update(token).digest(), fallback = `${adjectives[hash[0] % 16]} ${animals[hash[1] % 16]}`; let name: string;
  try {name = decodeURIComponent(headers.get('X-Huddle-Name') || '').trim();} catch {name = '';}
  if (name.length > 80 || [...name].some(item => item.charCodeAt(0) < 32 || item.charCodeAt(0) === 127)) throw new CollaborationError('validation','Choose a name of at most 80 characters.');
  return {id: 'visitor:' + hash.toString('hex').slice(0,40),name: name || fallback};
}
export function openReview(options: OpenReviewOptions) {
  const origin = new URL(options.origin).origin, environments = new Set(options.environments);
  if (!options.workspace || !environments.size) throw new Error('Name the public workspace and at least one environment.');
  const capabilities: Capabilities = {mentions: false,assignment: false,directory: false,editing: true,reactions: true,richText: true,search: true,attachments: true,flows: true,triage: true,...options.capabilities};
  return {
    async authorize(request: Request,scope: Scope): Promise<Authorization> {
      if (scope.workspace !== options.workspace || !environments.has(scope.environment)) throw new CollaborationError('forbidden','This review scope is not open.');
      return {actor: visitorIdentity(request.headers),capabilities};
    },
    // the custom visitor header already forces a CORS preflight; the Origin check is a second, independent barrier
    async verifyMutation(request: Request): Promise<void> {visitorIdentity(request.headers); if (request.headers.get('Origin') !== origin) throw new CollaborationError('forbidden','Cross-origin feedback writes are not allowed.');},
  };
}
