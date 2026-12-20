import {createHash,randomUUID} from 'node:crypto';

// In-process protocol simulations. They model documented conditional-write semantics; they are not AWS or GitHub.
const json = (status: number,value?: unknown) => new Response(value === undefined ? null : JSON.stringify(value),{status,headers: {'content-type': 'application/json'}});
const tick = () => new Promise<void>(resolve => queueMicrotask(resolve)); // let concurrent requests interleave
const bodyOf = async (init?: RequestInit) => init?.body ? new Uint8Array(await new Response(init.body).arrayBuffer()) : new Uint8Array();

export function fakeS3() {
  const objects = new Map<string,{etag: string; body: Uint8Array}>(); let unsigned = 0, puts = 0;
  const fetch = (async (input: string | URL | Request,init?: RequestInit) => {
    await tick(); const url = new URL(String(input)), headers = new Headers(init?.headers), method = init?.method ?? 'GET', current = objects.get(url.pathname);
    if (!headers.get('authorization')?.startsWith('AWS4-HMAC-SHA256 Credential=') || !headers.get('x-amz-date') || !headers.get('x-amz-content-sha256')) {unsigned++; return new Response(null,{status: 403});}
    if (method === 'GET') {
      if (!current) return new Response(null,{status: 404}); if (headers.get('if-none-match') === current.etag) return new Response(null,{status: 304,headers: {etag: current.etag}});
      return new Response(current.body.slice(),{status: 200,headers: {etag: current.etag}});
    }
    const body = await bodyOf(init); await tick();
    const match = headers.get('if-match'), none = headers.get('if-none-match'), latest = objects.get(url.pathname);
    if ((none === '*' && latest) || (match && latest?.etag !== match) || (match && !latest)) return new Response(null,{status: 412});
    const etag = `"${createHash('md5').update(body).update(randomUUID()).digest('hex')}"`; objects.set(url.pathname,{etag,body}); puts++; return new Response(null,{status: 200,headers: {etag}});
  }) as typeof globalThis.fetch;
  return {fetch,objects,stats: () => ({unsigned,puts})};
}

export function fakeGitHub() {
  const refs = new Map<string,string>(), commits = new Map<string,{tree: string; parents: string[]}>(), trees = new Map<string,Map<string,string>>(), blobs = new Map<string,Buffer>();
  const sha = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).update(randomUUID()).digest('hex');
  const ancestor = (from: string,target: string): boolean => from === target || (commits.get(from)?.parents ?? []).some(parent => ancestor(parent,target));
  const fetch = (async (input: string | URL | Request,init?: RequestInit) => {
    await tick(); const url = new URL(String(input)), method = init?.method ?? 'GET', route = url.pathname.replace(/^\/repos\/[^/]+\/[^/]+/,'');
    if (new Headers(init?.headers).get('authorization') !== 'Bearer test-token') return json(401,{message: 'Bad credentials'});
    const body = init?.body ? JSON.parse(String(init.body)) : undefined; let match: RegExpMatchArray | null;
    if (method === 'GET' && (match = route.match(/^\/git\/ref\/heads\/(.+)$/))) {const head = refs.get(match[1]); return head ? json(200,{object: {sha: head}}) : json(404,{message: 'Not Found'});}
    if (method === 'GET' && (match = route.match(/^\/git\/commits\/(\w+)$/))) {const commit = commits.get(match[1]); return commit ? json(200,{sha: match[1],tree: {sha: commit.tree}}) : json(404);}
    if (method === 'GET' && (match = route.match(/^\/git\/trees\/(\w+)$/))) {const tree = trees.get(match[1]); return tree ? json(200,{truncated: false,tree: [...tree].map(([path,blob]) => ({path,type: 'blob',sha: blob}))}) : json(404);}
    if (method === 'GET' && (match = route.match(/^\/git\/blobs\/(\w+)$/))) {const blob = blobs.get(match[1]); return blob ? json(200,{encoding: 'base64',content: blob.toString('base64')}) : json(404);}
    if (method === 'POST' && route === '/git/blobs') {const id = sha(body); blobs.set(id,Buffer.from(body.content,'base64')); return json(201,{sha: id});}
    if (method === 'POST' && route === '/git/trees') {const tree = new Map(body.base_tree ? trees.get(body.base_tree) : []); for (const entry of body.tree) tree.set(entry.path,entry.sha); const id = sha(body); trees.set(id,tree); return json(201,{sha: id});}
    if (method === 'POST' && route === '/git/commits') {const id = sha(body); commits.set(id,{tree: body.tree,parents: body.parents}); return json(201,{sha: id});}
    if (method === 'POST' && route === '/git/refs') {const name = body.ref.replace('refs/heads/',''); if (refs.has(name)) return json(422,{message: 'Reference already exists'}); refs.set(name,body.sha); return json(201,{});}
    if (method === 'PATCH' && (match = route.match(/^\/git\/refs\/heads\/(.+)$/))) {const head = refs.get(match[1]); if (!head) return json(422); if (!body.force && !ancestor(body.sha,head)) return json(422,{message: 'Update is not a fast forward'}); refs.set(match[1],body.sha); return json(200,{});}
    return json(404,{message: `Unhandled ${method} ${route}`});
  }) as typeof globalThis.fetch;
  return {fetch,refs};
}
