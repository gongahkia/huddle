import {spawn,type ChildProcess} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer,type Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {expect,test,type Locator,type Page} from '@playwright/test';
// One reviewer-to-agent journey on many kinds of site: the built `huddle mcp` command serves the widget, stores feedback and answers the agent.
type Site = {name: string; html(script: string): string; headers?: Record<string,string>; target(page: Page): Locator; prepare?(page: Page): Promise<unknown>; disturb?(page: Page): Promise<unknown>; mobile?: boolean};
const filler = '<p>Filler copy for a page that scrolls.</p>'.repeat(60), heading = (page: Page) => page.getByRole('heading',{name: 'Review target'});
const doc = (body: string,head = '') => (script: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Site</title>${head}</head><body>${body}${script}</body></html>`;
const sites: Site[] = [
  {name: 'plain static page',html: doc('<main><h1>Review target</h1><p>Copy</p></main>'),target: heading},
  {name: 'quirks-mode page without a doctype',html: script => `<title>Old</title><center><table width=600><tr><td><h1>Review target</h1></table></center>${script}`,target: heading},
  {name: 'strict content security policy',headers: {'Content-Security-Policy': "default-src 'none'; script-src 'nonce-n0nce'; style-src 'nonce-n0nce'; connect-src DEV; img-src blob: data:"},html: script => doc('<h1>Review target</h1>')(script.replace('<script ','<script nonce="n0nce" ')),target: heading},
  {name: 'hostile global styles',html: doc('<h1>Review target</h1><div class="veil"></div>','<style>*{all:revert;box-sizing:content-box!important;font:40px/3 fantasy!important;color:lime!important;letter-spacing:9px!important}div,button,textarea,form{display:none!important;transform:scale(3)!important}.veil{display:block!important;transform:none!important;position:fixed;inset:0;z-index:2147483647;pointer-events:none}</style>'),target: heading},
  {name: 'client-rendered app that replaces its DOM',html: doc('<div id="app"></div><button id="go">Go</button>',"<script>function draw(){document.querySelector('#app').innerHTML='<main><h1>Review target</h1><p>'+Math.random()+'</p></main>'}addEventListener('DOMContentLoaded',()=>{draw();document.querySelector('#go').onclick=()=>{history.pushState({},'',location.pathname+'?tab='+Math.random());draw()}})</script>"),target: heading,disturb: page => page.locator('#go').click()},
  {name: 'long page with a sticky header and an inner scroll area',html: doc(`<header style="position:sticky;top:0;background:#fff">Menu</header>${filler}<div id="pane" style="height:300px;overflow:auto">${filler}<h2>Review target</h2>${filler}</div>${filler}`),target: heading},
  {name: 'right-to-left page',html: script => doc('<main><h1>Review target</h1><p>مرحبا</p></main>')(script).replace('lang="en"','lang="ar" dir="rtl"'),target: heading},
  {name: 'transformed and zoomed layout',html: doc('<div style="transform:scale(.8) rotate(2deg);transform-origin:0 0;margin:80px"><section style="zoom:1.25"><h1>Review target</h1></section></div>'),target: heading},
  {name: 'open web components',html: doc('<x-card></x-card>',"<script>customElements.define('x-card',class extends HTMLElement{constructor(){super();this.attachShadow({mode:'open'}).innerHTML='<section><h2>Review target</h2></section>'}})</script>"),target: heading},
  {name: 'inline SVG chart',html: doc('<h1>Chart</h1><svg width="300" height="120" role="img" aria-label="Sales"><rect id="bar" x="40" y="20" width="60" height="90" fill="#17f"></rect></svg>'),target: page => page.locator('#bar')},
  {name: 'open modal dialog',html: doc('<h1>Behind</h1><dialog id="d"><h2>Review target</h2></dialog>'),target: heading,prepare: page => page.evaluate(() => (document.querySelector('#d') as HTMLDialogElement).showModal())},
  {name: 'data table with repeated rows',html: doc(`<table><thead><tr><th>Name</th><th>State</th></tr></thead><tbody>${Array.from({length: 40},(_,n) => `<tr><td>Row</td><td><button class="b">Edit</button></td></tr>${n === 17 ? '<tr><td>Review target</td><td><button class="b">Edit</button></td></tr>' : ''}`).join('')}</tbody></table>`),target: page => page.getByRole('cell',{name: 'Review target'})},
  {name: 'page with a base address and duplicate IDs',html: doc('<div id="x"><h2>Other</h2></div><div id="x"><h2>Review target</h2></div>','<base href="https://cdn.example.test/assets/">'),target: heading},
  {name: 'touch phone',mobile: true,html: doc('<main><h1>Review target</h1><p>Copy</p></main>'),target: heading},
];
const shortcuts = doc('<h1>Review target</h1><form><input id="own"><button>Send</button></form><output id="keys"></output>',"<script>let keys='',sent=0;addEventListener('DOMContentLoaded',()=>{document.addEventListener('keydown',e=>{keys+=e.key;document.querySelector('#keys').textContent=keys});document.querySelector('form').onsubmit=e=>{e.preventDefault();sent++;document.title='sent '+sent}})</script>");
let directory: string, agent: ChildProcess, web: Server, origin: string, dev: string, next = 0; const waiting = new Map<number,(reply: {result: {content: {text: string}[]}}) => void>(), log: string[] = [];
async function tool(name: string,args: object): Promise<string> {
  const id = ++next, reply = new Promise<{result: {content: {text: string}[]}}>(done => waiting.set(id,done)); agent.stdin!.write(JSON.stringify({jsonrpc: '2.0',id,method: 'tools/call',params: {name,arguments: args}}) + '\n'); return (await reply).result.content[0].text;
}
test.beforeAll(async ({browserName}) => {
  directory = await mkdtemp(join(tmpdir(),'huddle-sites-')); const port = {chromium: 4741,firefox: 4742,webkit: 4743}[browserName]; dev = `http://localhost:${port}`;
  agent = spawn(process.execPath,['packages/host/dist/cli.js','mcp','--port',String(port),'--file',join(directory,'feedback.sqlite')],{stdio: 'pipe'}); createInterface({input: agent.stdout!}).on('line',row => {const reply = JSON.parse(row); waiting.get(reply.id)?.(reply);}); agent.stderr!.on('data',part => log.push(String(part)));
  await expect.poll(() => log.join(''),{timeout: 15000}).toContain('Huddle is ready');
  web = createServer((request,response) => {if (request.url === '/app') {response.writeHead(200,{'Content-Type': 'text/html; charset=utf-8'}); response.end(shortcuts(`<script src="${dev}/huddle.js"></script>`)); return;} const site = sites[Number(new URL(request.url!,'http://x').pathname.slice(6))]; if (!site || !request.url!.startsWith('/site-')) {response.writeHead(404); response.end(); return;} const headers = Object.fromEntries(Object.entries(site.headers || {}).map(([key,value]) => [key,value.replace('DEV',dev)])); response.writeHead(200,{'Content-Type': 'text/html; charset=utf-8',...headers}); response.end(site.html(`<script src="${dev}/huddle.js"></script>`));});
  await new Promise<void>(done => web.listen(0,'localhost',done)); origin = `http://localhost:${(web.address() as {port: number}).port}`;
});
test.afterAll(async () => {web?.closeAllConnections(); web?.close(); agent?.stdin!.end(); await new Promise(done => agent.exitCode === null ? agent.once('exit',done) : done(undefined)); await rm(directory,{recursive: true,force: true});});
for (const [index,site] of sites.entries()) test(`a reviewer pins feedback and an agent resolves it: ${site.name}`,async ({page,browserName}) => {
  test.setTimeout(40000); const errors: string[] = [], path = `/site-${index}`, note = `Tighten this (${site.name})`; page.on('pageerror',error => errors.push(error.message));
  if (site.mobile) await page.setViewportSize({width: 375,height: 740});
  await page.goto(origin + path); await site.prepare?.(page); const target = site.target(page), pick = page.getByRole('button',{name: 'Add pinned comment',exact: true});
  await pick.click(); await page.getByRole('textbox',{name: /name/i}).fill('Ada'); await page.getByRole('button',{name: 'Continue',exact: true}).click();
  await expect(page.getByText(/Click .*Escape to cancel/)).toBeVisible(); await target.scrollIntoViewIfNeeded(); await target.click(); // the first + leads straight to picking
  await page.getByLabel('Your comment',{exact: true}).fill(note); await page.getByRole('button',{name: 'Post comment',exact: true}).click(); await expect(page.getByText('Comment saved.',{exact: true})).toBeVisible({timeout: 15000});
  await page.getByRole('button',{name: 'Collapse feedback',exact: true}).click(); const pin = page.locator('button.pin'); await expect(pin).toHaveCount(1); await expect(pin).toBeVisible();
  const near = async () => {const a = (await target.boundingBox())!, b = (await pin.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; return Math.max(a.x - x,x - a.x - a.width,a.y - y,y - a.y - a.height,0);}; await expect.poll(near).toBeLessThan(40);
  await site.disturb?.(page); await page.reload(); await site.prepare?.(page); await target.scrollIntoViewIfNeeded(); await expect(pin).toHaveCount(1); await expect.poll(near).toBeLessThan(40); // finds the element again
  if (browserName === 'chromium') await page.screenshot({path: `output/sites/${index}-${site.name.replace(/\W+/g,'-')}.png`});
  const brief = await tool('list_feedback',{page: path}), id = /^- `([^`]+)`/m.exec(brief)![1]; expect(brief).toContain(note); expect(brief).toContain('Ada');
  await tool('reply_to_feedback',{threadId: id,body: 'Done, please check.'}); if (index) {await page.reload(); await site.prepare?.(page);} await page.getByRole('button',{name: 'Expand feedback',exact: true}).click(); await expect(page.getByText('Done, please check.').first()).toBeVisible({timeout: 15000});
  expect(await tool('set_feedback_status',{threadId: id,status: 'resolved'})).toBe('Marked resolved.'); if (!index) await expect(page.getByText('Done, please check.')).toHaveCount(0,{timeout: 15000}); expect(errors).toEqual([]); // the first site also proves live updates; waiting for polling on every site only costs time
});
test('a site keeps its own shortcuts, forms and dialogs while a reviewer types',async ({page}) => {
  await page.goto(origin + '/app'); await page.getByRole('button',{name: 'Add pinned comment',exact: true}).click(); await page.getByRole('button',{name: 'Continue',exact: true}).click(); await expect(page.getByText(/Click .*Escape to cancel/)).toBeVisible(); await heading(page).click(); await page.getByLabel('Your comment',{exact: true}).pressSequentially('gj?'); await expect(page.locator('#keys')).toHaveText('');
  await page.locator('#own').fill('mine'); await page.locator('#own').press('Enter'); await expect(page).toHaveTitle('sent 1'); await expect(page.getByLabel('Your comment',{exact: true})).toHaveValue('gj?');
});
