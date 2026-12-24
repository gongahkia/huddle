import {createServer} from 'node:http';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHostHandler} from './http';
import {nodeHttp} from './node-http';
import {openReview} from './open';
import {installSqlite,SqliteBackend} from './sqlite';
import {ReviewStore} from './store';
// Development only: a loopback review server for one project. Feedback lives in a private file next to the code.
export const devScope = {workspace: 'local',environment: 'dev'}, devPort = 4747;
export type DevOptions = {port?: number; file?: string; allowOrigins?: string[]; client?: string};
const loopback = (origin: string) => {try {const {hostname,protocol} = new URL(origin); return /^https?:$/.test(protocol) && (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) || /\.(localhost|test)$/.test(hostname));} catch {return false;}};
const clientScript = () => readFileSync(join(dirname(fileURLToPath(import.meta.url)),'dev-client.js'),'utf8');
export async function startDev(options: DevOptions = {}) {
  const port = options.port ?? devPort, file = resolve(options.file ?? '.huddle/feedback.sqlite'), allowed = new Set((options.allowOrigins ?? []).map(value => new URL(value).origin)), client = options.client ?? clientScript();
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('Choose a port from 0 to 65535.');
  const directory = dirname(file); if (!existsSync(directory)) {mkdirSync(directory,{recursive: true,mode: 0o700}); writeFileSync(join(directory,'.gitignore'),'*\n');} // feedback stays out of Git unless you decide otherwise
  let backend: SqliteBackend | undefined, base = '';
  const access = openReview({origin: 'http://localhost',workspace: devScope.workspace,environments: [devScope.environment],capabilities: {journey: true}});
  const handler = createHostHandler({api: request => new ReviewStore(backend!,scope => access.authorize(request,scope)),verifyMutation: () => {}}); // origins are checked below, before any handler runs
  const server = createServer((request,response) => {
    const {port: actual} = server.address() as {port: number}, origin = request.headers.origin, path = (request.url || '/').split('?')[0];
    const fail = (status: number,message: string) => {response.writeHead(status,{'Content-Type': 'text/plain; charset=utf-8'}); response.end(message);};
    if (!['localhost','127.0.0.1','[::1]'].some(name => request.headers.host === `${name}:${actual}`)) return fail(403,'Open this server through localhost.'); // DNS rebinding
    if (request.method === 'GET' && path === '/huddle.js') {response.writeHead(200,{'Content-Type': 'text/javascript; charset=utf-8','Cache-Control': 'no-store','Cross-Origin-Resource-Policy': 'cross-origin'}); response.end(client); return;}
    if (origin !== undefined) {
      if (!loopback(origin) && !allowed.has(origin)) return fail(403,'This origin is not allowed. Restart with --allow-origin.');
      response.setHeader('Access-Control-Allow-Origin',origin); response.setHeader('Access-Control-Expose-Headers','Content-Disposition');
    }
    if (request.method === 'OPTIONS') {response.writeHead(204,{'Access-Control-Allow-Methods': 'GET, POST, PATCH','Access-Control-Allow-Headers': 'Content-Type, X-Huddle-Visitor, X-Huddle-Name, X-Huddle-Attachment','Access-Control-Allow-Private-Network': 'true','Access-Control-Max-Age': '600'}); response.end(); return;}
    if (request.method === 'GET' && path === '/huddle-dev.json') {response.writeHead(200,{'Content-Type': 'application/json','Cache-Control': 'no-store'}); response.end(JSON.stringify({kind: 'huddle-dev',file})); return;}
    if (path.startsWith('/api/huddle/v2/')) {void nodeHttp(request,response,handler,base); return;}
    fail(404,'Huddle development server. Add <script src="/huddle.js"> from this address to your page.');
  });
  await new Promise<void>((done,reject) => {server.once('error',reject); server.listen(port,'127.0.0.1',done);}); // claim the port before touching the file
  try {installSqlite(file); backend = new SqliteBackend(file);} catch (error) {server.close(); throw error;}
  base = `http://localhost:${(server.address() as {port: number}).port}`;
  return {url: base,file,snippet: `<script src="${base}/huddle.js"></script>`,async close() {server.closeAllConnections(); await new Promise(done => server.close(done)); await backend!.close();}};
}
