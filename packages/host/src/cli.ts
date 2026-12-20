#!/usr/bin/env node
import {existsSync,realpathSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {pathToFileURL} from 'node:url';

// Developer setup: choose where team feedback lives, then generate server wiring. It never connects to storage.
export const frameworks = {next: 'Next.js route handler',express: 'Express middleware',fastify: 'Fastify plugin'} as const;
export type Framework = keyof typeof frameworks;
type Choice = {label: string; group: 'Existing database' | 'Separate file' | 'Outside a database'; pros: string[]; cons: string[]; env: string[]; imports: string; setup: string; install: string; open: string};
export const storageOptions = {
  postgres: {label: 'PostgreSQL (your existing database)',group: 'Existing database',pros: ['No new infrastructure, credentials or backups','Multi-instance safe (advisory locks)','Fastest reads/writes; consistent paged snapshots'],cons: ['Adds a dedicated `huddle` schema to your database','Needs the `pg` driver on the server'],env: ['DATABASE_URL'],
    imports: `import {Pool} from 'pg';\nimport {installPostgres,PostgresBackend} from '@huddle/host/postgres';`,setup: `const pool = new Pool({connectionString: required('DATABASE_URL')}); // or reuse your app's existing pool\nconst options = {schema: 'huddle'};`,install: 'installPostgres(pool,options)',open: 'PostgresBackend.open(pool,options)'},
  mysql: {label: 'MySQL (your existing database)',group: 'Existing database',pros: ['No new infrastructure, credentials or backups','Multi-instance safe'],cons: ['Adds `huddle_*` tables to your database','Needs the `mysql2` driver on the server'],env: ['DATABASE_URL'],
    imports: `import {createPool} from 'mysql2/promise';\nimport {installMysql,MysqlBackend} from '@huddle/host/mysql';`,setup: `const pool = createPool(required('DATABASE_URL')); // or reuse your app's existing pool\nconst options = {prefix: 'huddle'};`,install: 'installMysql(pool,options)',open: 'MysqlBackend.open(pool,options)'},
  mongodb: {label: 'MongoDB (your existing database)',group: 'Existing database',pros: ['No new infrastructure, credentials or backups','Multi-instance safe (replica-set transactions)'],cons: ['Adds `huddle_*` collections to your database','Requires a replica set or Atlas'],env: ['MONGODB_URL'],
    imports: `import {MongoClient} from 'mongodb';\nimport {installMongodb,MongodbBackend} from '@huddle/host/mongodb';`,setup: `const client = new MongoClient(required('MONGODB_URL')); // or reuse your app's existing client\nconst db = client.db();\nconst options = {prefix: 'huddle'};`,install: 'installMongodb(client,db,options)',open: 'MongodbBackend.open(client,db,options)'},
  sqlite: {label: 'SQLite file (separate from your database)',group: 'Separate file',pros: ['Keeps feedback out of your app database','No driver or service; built into Node 24'],cons: ['Needs a persistent disk: unsuitable for serverless, ephemeral containers or several replicas','You own backups of the file'],env: ['HUDDLE_SQLITE_PATH'],
    imports: `import {installSqlite,SqliteBackend} from '@huddle/host/sqlite';`,setup: `const path = required('HUDDLE_SQLITE_PATH');`,install: 'installSqlite(path)',open: 'new SqliteBackend(path)'},
  s3: {label: 'S3-compatible bucket (S3, R2, MinIO)',group: 'Outside a database',pros: ['No database tables; works on serverless','Multi-instance safe (conditional writes)','Cheap, durable object storage'],cons: ['Another set of cloud credentials','Whole dataset is one JSON object: every write rewrites it (32 MiB default cap)','Higher latency than a database'],env: ['HUDDLE_S3_ENDPOINT','HUDDLE_S3_REGION','HUDDLE_S3_BUCKET','HUDDLE_S3_ACCESS_KEY_ID','HUDDLE_S3_SECRET_ACCESS_KEY','HUDDLE_CURSOR_SECRET'],
    imports: `import {installS3,S3Backend} from '@huddle/host/s3';`,setup: `const options = {endpoint: required('HUDDLE_S3_ENDPOINT'),region: required('HUDDLE_S3_REGION'),bucket: required('HUDDLE_S3_BUCKET'),key: 'huddle/feedback.json',accessKeyId: required('HUDDLE_S3_ACCESS_KEY_ID'),secretAccessKey: required('HUDDLE_S3_SECRET_ACCESS_KEY'),cursorSecret: required('HUDDLE_CURSOR_SECRET')};`,install: 'installS3(options)',open: 'S3Backend.open(options)'},
  github: {label: 'GitHub repository branch (via API)',group: 'Outside a database',pros: ['No database tables; works on serverless','Feedback versioned next to your code; readable by coding agents','Multi-instance safe (fast-forward ref updates)'],cons: ['Server holds a repo-scoped token','Every write is a commit: feedback stays in git history permanently','Slowest option; GitHub API rate limits apply','Whole dataset is one JSON file (32 MiB default cap)'],env: ['HUDDLE_GITHUB_OWNER','HUDDLE_GITHUB_REPO','HUDDLE_GITHUB_TOKEN','HUDDLE_CURSOR_SECRET'],
    imports: `import {installGitHub,GitHubBackend} from '@huddle/host/git';`,setup: `const options = {owner: required('HUDDLE_GITHUB_OWNER'),repo: required('HUDDLE_GITHUB_REPO'),token: required('HUDDLE_GITHUB_TOKEN'),branch: 'huddle-feedback',path: '.huddle/feedback.json',cursorSecret: required('HUDDLE_CURSOR_SECRET')};`,install: 'installGitHub(options)',open: 'GitHubBackend.open(options)'},
  'git-remote': {label: 'Any git remote (GitLab, Gitea, self-hosted)',group: 'Outside a database',pros: ['No database tables','Feedback versioned next to your code; readable by coding agents','Works with any git host'],cons: ['Needs the git binary and a writable cache directory: not for most serverless hosts','Every write is a commit: feedback stays in git history permanently','Credentials live in the remote URL or git config'],env: ['HUDDLE_GIT_REMOTE','HUDDLE_CURSOR_SECRET'],
    imports: `import {installGitRemote,GitRemoteBackend} from '@huddle/host/git';`,setup: `const options = {remote: required('HUDDLE_GIT_REMOTE'),branch: 'huddle-feedback',path: '.huddle/feedback.json',cacheDir: process.env.HUDDLE_GIT_CACHE_DIR,cursorSecret: required('HUDDLE_CURSOR_SECRET')};`,install: 'installGitRemote(options)',open: 'GitRemoteBackend.open(options)'},
} satisfies Record<string,Choice>;
export type Storage = keyof typeof storageOptions;

export function comparison(): string {
  const lines: string[] = []; let group = '';
  for (const [id,option] of Object.entries(storageOptions) as [Storage,Choice][]) {
    if (option.group !== group) {group = option.group; lines.push('',`== ${group} ==`);}
    lines.push(`  [${id}] ${option.label}`,...option.pros.map(item => `      + ${item}`),...option.cons.map(item => `      - ${item}`));
  }
  return lines.join('\n').trimStart();
}

const header = (storage: Storage) => `// Generated by \`huddle init\` (storage: ${storage}). This file is yours: review and edit it.\n`;
export function generate(framework: Framework,storage: Storage): Record<string,string> {
  const option: Choice = storageOptions[storage];
  const files: Record<string,string> = {
    'storage.ts': `${header(storage)}import {CollaborationError,ReviewStore,type Authorization,type Backend,type Scope} from '@huddle/host';
${option.imports}

const required = (name: string) => {const value = process.env[name]; if (!value) throw new Error(\`Set \${name} for Huddle storage.\`); return value;};
${option.setup}

// Run once, deliberately, from install.ts. Opening never creates storage.
export const installHuddleStorage = () => ${option.install};
let backend: Promise<Backend> | undefined;
export const huddleBackend = () => backend ??= Promise.resolve(${option.open}); // one backend per process

// Connect your app's session and access policy. Denial must throw CollaborationError('unauthenticated'|'forbidden').
// Never take the author or scope from request headers/body. See @huddle/host README "Open or authenticated review".
async function authorize(request: Request,scope: Scope,signal: AbortSignal): Promise<Authorization> {
  void request; void scope; signal.throwIfAborted();
  throw new CollaborationError('unauthenticated','Connect Huddle to your app session in huddle/storage.ts.'); // fail closed until implemented
}
export async function huddleApi(request: Request,signal: AbortSignal) {
  signal.throwIfAborted(); return new ReviewStore(await huddleBackend(),(scope,signal) => authorize(request,scope,signal));
}
export const huddleOrigin = required('HUDDLE_ORIGIN'); // canonical https origin of the reviewed site
// Add your app's CSRF check here; the Origin comparison is a minimum, not a replacement.
export async function verifyMutation(request: Request,signal: AbortSignal) {
  signal.throwIfAborted(); if (request.headers.get('Origin') !== huddleOrigin) throw new CollaborationError('forbidden','Cross-origin feedback writes are not allowed.');
}
`,
    'install.ts': `${header(storage)}import {installHuddleStorage} from './storage';
// Run deliberately against the verified destination, e.g. \`npx tsx huddle/install.ts\`. Repeating it keeps existing feedback.
await installHuddleStorage();
console.log('Huddle storage is installed.');
`,
  };
  if (framework === 'next') files['next-route.ts'] = `${header(storage)}import {createNextHandler} from '@huddle/host/next';
import {huddleApi,verifyMutation} from './storage';
// In app/api/huddle/v2/[...path]/route.ts:
//   export const runtime = 'nodejs';
//   export {GET,POST,PATCH} from '<path to>/huddle/next-route';
const handler = createNextHandler({api: huddleApi,verifyMutation});
export const GET = handler, POST = handler, PATCH = handler;
`;
  if (framework === 'express') files['express.ts'] = `${header(storage)}import {createExpressMiddleware} from '@huddle/host/express';
import {huddleApi,huddleOrigin,verifyMutation} from './storage';
// app.use(huddleMiddleware) before your JSON/body parsers.
export const huddleMiddleware = createExpressMiddleware({origin: huddleOrigin,api: huddleApi,verifyMutation});
`;
  if (framework === 'fastify') files['fastify.ts'] = `${header(storage)}import {createFastifyPlugin} from '@huddle/host/fastify';
import {huddleApi,huddleOrigin,verifyMutation} from './storage';
// await app.register(huddlePlugin);
export const huddlePlugin = createFastifyPlugin({origin: huddleOrigin,api: huddleApi,verifyMutation});
`;
  return files;
}

const usage = `Usage: huddle init [--framework next|express|fastify] [--storage ${Object.keys(storageOptions).join('|')}] [--dir huddle] [--force]
       huddle options     print the storage comparison`;
async function ask<T extends string>(rl: ReturnType<typeof createInterface>,question: string,choices: readonly T[]): Promise<T> {
  for (;;) {const answer = (await rl.question(`${question} [${choices.join('/')}]: `)).trim() as T; if (choices.includes(answer)) return answer; console.log(`Choose one of: ${choices.join(', ')}`);}
}
export async function main(argv: string[],cwd = process.cwd()) {
  const [command,...rest] = argv, flags: Record<string,string | true> = {};
  for (let i = 0; i < rest.length; i++) {const flag = rest[i]; if (!flag.startsWith('--')) throw new Error(usage); const next = rest[i+1]; if (next && !next.startsWith('--')) {flags[flag.slice(2)] = next; i++;} else flags[flag.slice(2)] = true;}
  if (command === 'options') {console.log(comparison()); return;}
  if (command !== 'init') throw new Error(usage);
  let framework = flags.framework as Framework | undefined, storage = flags.storage as Storage | undefined;
  if (framework !== undefined && !(framework in frameworks)) throw new Error(`Unknown framework.\n${usage}`); if (storage !== undefined && !(storage in storageOptions)) throw new Error(`Unknown storage.\n${usage}`);
  if (!framework || !storage) {
    if (!process.stdin.isTTY) throw new Error(`Pass --framework and --storage when not running interactively.\n${usage}`);
    const rl = createInterface({input: process.stdin,output: process.stdout});
    try {framework ??= await ask(rl,'Server framework',Object.keys(frameworks) as Framework[]); console.log('\nWhere should team feedback be stored?\n\n'+comparison()+'\n'); storage ??= await ask(rl,'Storage',Object.keys(storageOptions) as Storage[]);}
    finally {rl.close();}
  }
  const dir = resolve(cwd,typeof flags.dir === 'string' ? flags.dir : 'huddle'), files = generate(framework,storage);
  const existing = Object.keys(files).filter(name => existsSync(join(dir,name))); if (existing.length && flags.force !== true) throw new Error(`Refusing to overwrite ${existing.join(', ')} in ${dir}; pass --force.`);
  for (const [name,content] of Object.entries(files)) {await mkdir(dirname(join(dir,name)),{recursive: true}); await writeFile(join(dir,name),content);}
  const option: Choice = storageOptions[storage];
  console.log(`\nWrote ${Object.keys(files).map(name => join(dir,name)).join(', ')}\n\nNext:\n  1. Set ${[...option.env,'HUDDLE_ORIGIN'].join(', ')} in your server environment${option.env.includes('HUDDLE_CURSOR_SECRET') ? ' (HUDDLE_CURSOR_SECRET: `openssl rand -hex 32`)' : ''}.\n  2. Implement authorize() and your CSRF check in storage.ts.\n  3. Run install.ts once against the verified destination.\n  4. Mount the ${frameworks[framework]} and point @huddle/browser/http at /api/huddle/v2.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) // bin links are symlinks
  main(process.argv.slice(2)).catch(error => {console.error(error instanceof Error ? error.message : error); process.exitCode = 1;});
