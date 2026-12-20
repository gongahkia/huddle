import {execFile} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DocumentBackend,installDocument,type DocumentOptions,type DocumentTransport} from './document';

// Feedback committed as one JSON file on a dedicated branch; a non-fast-forward ref update is the compare-and-swap.
type Location = {branch?: string; path?: string; message?: string};
const validate = (location: Location) => {
  const branch = location.branch ?? 'huddle-feedback', path = location.path ?? '.huddle/feedback.json';
  if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(branch) || branch.includes('..') || branch.endsWith('.lock')) throw new Error('Invalid feedback branch name.');
  if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(path) || path.split('/').some(part => part === '.' || part === '..' || part === '.git')) throw new Error('Invalid feedback file path.');
  return {branch,path,message: location.message ?? 'Update Huddle feedback'};
};

// GitHub REST git-data API: works from serverless hosts without a git binary or disk.
export type GitHubOptions = Location & {owner: string; repo: string; token: string; apiUrl?: string; fetch?: typeof fetch; timeoutMs?: number};
export function githubTransport(options: GitHubOptions): DocumentTransport {
  const {branch,path,message} = validate(options); if (!/^[A-Za-z0-9_.-]+$/.test(options.owner) || !/^[A-Za-z0-9_.-]+$/.test(options.repo)) throw new Error('Invalid GitHub repository.');
  const api = new URL(options.apiUrl ?? 'https://api.github.com'); if (api.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(api.hostname)) throw new Error('Use an HTTPS GitHub API URL.');
  const base = `${api.href.replace(/\/$/,'')}/repos/${options.owner}/${options.repo}`, call = options.fetch ?? fetch, timeout = options.timeoutMs ?? 15000;
  const request = async (method: string,route: string,signal: AbortSignal,body?: unknown) => {
    const response = await call(base+route,{method,signal: AbortSignal.any([signal,AbortSignal.timeout(timeout)]),redirect: 'error',headers: {accept: 'application/vnd.github+json',authorization: `Bearer ${options.token}`,'x-github-api-version': '2022-11-28',...(body ? {'content-type': 'application/json'} : {})},body: body ? JSON.stringify(body) : undefined});
    const text = await response.text(); return {status: response.status,json: text ? JSON.parse(text) : undefined};
  };
  const ok = <T>(result: {status: number; json: unknown},what: string): T => {if (result.status < 200 || result.status > 299) throw new Error(`GitHub ${what} failed with HTTP ${result.status}.`); return result.json as T;};
  const head = async (signal: AbortSignal) => {const ref = await request('GET',`/git/ref/heads/${branch}`,signal); if (ref.status === 404) return undefined; return ok<{object: {sha: string}}>(ref,'branch lookup').object.sha;};
  const treeOf = async (commit: string,signal: AbortSignal) => ok<{tree: {sha: string}}>(await request('GET',`/git/commits/${commit}`,signal),'commit lookup').tree.sha;
  return {
    description: `github:${options.owner}/${options.repo}@${branch}:${path}`,
    async read(known,signal) {
      const commit = await head(signal); if (!commit) return undefined; if (commit === known) return {version: commit,unchanged: true};
      const tree = ok<{tree: {path: string; type: string; sha: string}[]; truncated: boolean}>(await request('GET',`/git/trees/${await treeOf(commit,signal)}?recursive=1`,signal),'tree lookup');
      const entry = tree.tree.find(item => item.path === path && item.type === 'blob'); if (!entry) {if (tree.truncated) throw new Error('Feedback branch tree is too large; use a dedicated branch.'); return undefined;}
      const blob = ok<{content: string; encoding: string}>(await request('GET',`/git/blobs/${entry.sha}`,signal),'blob read'); if (blob.encoding !== 'base64') throw new Error('Unexpected GitHub blob encoding.');
      return {version: commit,body: new Uint8Array(Buffer.from(blob.content,'base64'))};
    },
    async write(body,expected,signal) {
      const blob = ok<{sha: string}>(await request('POST','/git/blobs',signal,{content: Buffer.from(body).toString('base64'),encoding: 'base64'}),'blob write').sha;
      const tree = ok<{sha: string}>(await request('POST','/git/trees',signal,{...(expected ? {base_tree: await treeOf(expected,signal)} : {}),tree: [{path,mode: '100644',type: 'blob',sha: blob}]}),'tree write').sha;
      const commit = ok<{sha: string}>(await request('POST','/git/commits',signal,{message,tree,parents: expected ? [expected] : []}),'commit write').sha;
      const ref = expected ? await request('PATCH',`/git/refs/heads/${branch}`,signal,{sha: commit,force: false}) : await request('POST','/git/refs',signal,{ref: `refs/heads/${branch}`,sha: commit});
      if (ref.status === 422 || ref.status === 409) return 'conflict'; ok(ref,'branch update'); return commit; // 422: not a fast-forward, or branch already exists
    },
  };
}

// Any git remote (GitLab, Gitea, a bare repository, …) through the git binary; needs a writable cache directory.
export type GitRemoteOptions = Location & {remote: string; cacheDir?: string; author?: {name: string; email: string}; env?: Record<string,string>; timeoutMs?: number};
export function gitRemoteTransport(options: GitRemoteOptions): DocumentTransport {
  const {branch,path,message} = validate(options), author = options.author ?? {name: 'Huddle',email: 'huddle@localhost'}, timeout = options.timeoutMs ?? 30000;
  if (!options.remote || options.remote.startsWith('-')) throw new Error('Invalid git remote.');
  let ready: Promise<string> | undefined; const tracking = `refs/huddle/${branch}`;
  const git = (dir: string,args: string[],signal: AbortSignal,input?: Uint8Array,env: Record<string,string> = {}) => new Promise<Buffer>((resolve,reject) => {
    const child = execFile('git',['--git-dir',dir,...args],{signal: AbortSignal.any([signal,AbortSignal.timeout(timeout)]),encoding: 'buffer',maxBuffer: 256 * 1024 * 1024,env: {...process.env,...options.env,...env,GIT_TERMINAL_PROMPT: '0',LC_ALL: 'C',GIT_AUTHOR_NAME: author.name,GIT_AUTHOR_EMAIL: author.email,GIT_COMMITTER_NAME: author.name,GIT_COMMITTER_EMAIL: author.email}},
      (error,stdout,stderr) => error ? reject(Object.assign(error,{stderr: stderr.toString()})) : resolve(stdout));
    if (input) child.stdin!.end(input); else child.stdin?.end();
  });
  const repo = (signal: AbortSignal) => ready ??= (async () => {const dir = options.cacheDir ?? await mkdtemp(join(tmpdir(),'huddle-git-')); await git(dir,['init','--bare','--quiet'],signal); return dir;})().catch(value => {ready = undefined; throw value;});
  const fetchHead = async (dir: string,signal: AbortSignal) => {
    try {await git(dir,['fetch','--quiet','--no-tags','--',options.remote,`+refs/heads/${branch}:${tracking}`],signal);}
    catch (value) {if (!signal.aborted && /couldn't find remote ref/i.test((value as {stderr?: string}).stderr ?? '')) return undefined; throw value;}
    return (await git(dir,['rev-parse','--verify',`${tracking}^{commit}`],signal)).toString().trim();
  };
  return {
    description: `git:${options.remote.replace(/\/\/[^@/]*@/,'//')}@${branch}:${path}`, // never print credentials embedded in a remote URL
    async read(known,signal) {
      const dir = await repo(signal), commit = await fetchHead(dir,signal); if (!commit) return undefined; if (commit === known) return {version: commit,unchanged: true};
      try {return {version: commit,body: new Uint8Array(await git(dir,['cat-file','blob',`${commit}:${path}`],signal))};}
      catch {return undefined;} // branch exists without the feedback file
    },
    async write(body,expected,signal) {
      const dir = await repo(signal), blob = (await git(dir,['hash-object','-w','--stdin'],signal,body)).toString().trim(), index = join(dir,`huddle-index-${process.pid}-${Date.now()}`);
      try {
        const env = {GIT_INDEX_FILE: index};
        if (expected) await git(dir,['read-tree',expected],signal,undefined,env); else await git(dir,['read-tree','--empty'],signal,undefined,env);
        await git(dir,['update-index','--add','--cacheinfo',`100644,${blob},${path}`],signal,undefined,env);
        const tree = (await git(dir,['write-tree'],signal,undefined,env)).toString().trim();
        const commit = (await git(dir,['commit-tree',tree,...(expected ? ['-p',expected] : []),'-m',message],signal)).toString().trim();
        try {await git(dir,['push','--quiet','--',options.remote,`${commit}:refs/heads/${branch}`],signal);} // no --force: rejected unless it fast-forwards from expected
        catch (value) {if (signal.aborted) throw value; const stderr = (value as {stderr?: string}).stderr ?? ''; if (/\[rejected\]|non-fast-forward|fetch first|incorrect old value provided|cannot lock ref/i.test(stderr)) return 'conflict'; throw value;}
        return commit;
      } finally {await rm(index,{force: true});}
    },
  };
}
export const installGitHub = (options: GitHubOptions,signal?: AbortSignal) => installDocument(githubTransport(options),signal);
export const GitHubBackend = {open: (options: GitHubOptions & DocumentOptions) => DocumentBackend.openTransport(githubTransport(options),options)};
export const installGitRemote = (options: GitRemoteOptions,signal?: AbortSignal) => installDocument(gitRemoteTransport(options),signal);
export const GitRemoteBackend = {open: (options: GitRemoteOptions & DocumentOptions) => DocumentBackend.openTransport(gitRemoteTransport(options),options)};
