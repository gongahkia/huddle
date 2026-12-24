import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {expect,test,type Page} from '@playwright/test';
import {png} from '../fixtures/images';
// ADR 0003 part B in the playground: frame/shadow/region pins and screenshot attachments through the real SDK and HTTP host.
const origin = `http://localhost:${process.env.HUDDLE_BROWSER_FIXTURE_PORT || 4326}`, examples = `http://localhost:${process.env.EXAMPLES_PORT || 4321}`;
async function open(page: Page,path = 'embeds',scenario = 'populated') {
  await page.addInitScript(() => {const violations: string[] = []; Reflect.set(window,'cspViolations',violations); document.addEventListener('securitypolicyviolation',event => violations.push(event.violatedDirective));});
  await page.setViewportSize({width: 1280,height: 900}); await page.goto(`${origin}/playground/app/${path}?reviewer=alex&scenario=${scenario}`);
  await page.getByRole('button',{name: 'Expand feedback',exact: true}).click(); await expect(page.locator('.content')).toHaveAttribute('aria-busy','false',{timeout: 20000});
}
const posted = (page: Page) => page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/playground/v2/threads');
async function pinAndPost(page: Page,pick: () => Promise<void>,note: string) {
  await page.getByRole('button',{name: 'Add pinned comment',exact: true}).click(); await pick(); await page.mouse.move(2,880); // leave pins so their hover previews close
  await page.getByLabel('Your comment',{exact: true}).fill(note); const request = posted(page); await page.getByRole('button',{name: 'Post comment',exact: true}).click();
  await expect(page.getByText('Comment saved.',{exact: true})).toBeVisible(); await page.getByRole('button',{name: 'Back to comments',exact: true}).click(); return (await request).postDataJSON().anchor;
}
test('seeded pins resolve inside a same-origin frame, an open shadow root and a canvas region',async ({page}) => {
  await open(page,'embeds','busy'); await page.getByRole('button',{name: 'Collapse feedback',exact: true}).click();
  for (const label of ['Read the notes','On track','Weekly progress chart']) await expect(page.getByRole('button',{name: `Open feedback: ${label}`,exact: true})).toBeVisible();
  const pin = page.getByRole('button',{name: 'Open feedback: Read the notes',exact: true}), box = await page.locator('#release-frame').boundingBox(), at = await pin.boundingBox();
  expect(at!.x).toBeGreaterThan(box!.x); expect(at!.y).toBeGreaterThan(box!.y); expect(at!.y).toBeLessThan(box!.y + box!.height);
  await page.frameLocator('#release-frame').locator('html').evaluate(() => window.scrollBy(0,400)); await expect(pin).toHaveCount(0); // scrolled out of the frame's clip
  const chart = page.getByRole('button',{name: 'Open feedback: Weekly progress chart',exact: true}), canvas = (await page.locator('#trend-chart').boundingBox())!, region = (await chart.boundingBox())!;
  expect(region.x + region.width / 2).toBeCloseTo(canvas.x + canvas.width * .825,-1); expect(region.y + region.height / 2).toBeCloseTo(canvas.y + canvas.height * .35,-1);
});
test('new pins record frames, shadow hosts and region fallbacks for canvas, closed components and cross-origin frames',async ({page,browserName}) => {
  test.setTimeout(60000); await open(page); const note = (kind: string) => `${kind} ${browserName} ${Date.now()}`;
  expect(await pinAndPost(page,() => page.frameLocator('#release-frame').getByRole('button',{name: 'Read the notes'}).click(),note('frame'))).toMatchObject({kind: 'element',label: 'Read the notes',frames: ['[id="release-frame"]']});
  expect(await pinAndPost(page,() => page.locator('atlas-badge strong').click(),note('shadow'))).toMatchObject({kind: 'element',label: 'On track',shadowHosts: ['[id="team-badge"]']});
  const canvas = (await page.locator('#trend-chart').boundingBox())!;
  const region = await pinAndPost(page,async () => {await page.mouse.move(canvas.x + 40,canvas.y + 30); await page.mouse.down(); await page.mouse.move(canvas.x + 200,canvas.y + 90,{steps: 5}); await page.mouse.up();},note('canvas'));
  expect(region).toMatchObject({kind: 'region',selector: '[id="trend-chart"]',tag: 'canvas'}); expect(region.region.width).toBeGreaterThan(.2); expect(region.region.height).toBeGreaterThan(.2);
  expect(await pinAndPost(page,() => page.locator('atlas-sealed').click(),note('closed'))).toMatchObject({kind: 'region',selector: '[id="sealed-badge"]',region: {width: 0,height: 0}});
  expect(await pinAndPost(page,async () => {await page.evaluate(() => document.getElementById('partner-frame')!.scrollIntoView({block: 'center'})); const shield = page.locator('.frame-shield'); await expect(shield).toHaveCount(1); await expect.poll(async () => (await shield.boundingBox())?.y ?? -1).toBeGreaterThan(0); await shield.click();},note('cross-origin'))).toMatchObject({kind: 'region',selector: '[id="partner-frame"]',tag: 'iframe'});
  await page.getByRole('button',{name: 'Collapse feedback',exact: true}).click(); await expect(page.locator('button.pin').first()).toBeVisible(); // the populated workspace is shared across runs, so counts vary
  expect(await page.evaluate(() => Reflect.get(window,'cspViolations'))).toEqual([]);
});
test('page renders and attached images are previewed, removable, uploaded with the comment and viewable full size',async ({page,browserName}) => {
  test.setTimeout(60000);
  await page.addInitScript(() => { // a fixture stream stands in for the browser's screen-capture picker, which automation cannot answer
    let calls = 0; Reflect.set(window,'displayCalls',() => calls);
    navigator.mediaDevices.getDisplayMedia = async () => {calls++; if (calls === 1) throw new DOMException('Declined','NotAllowedError'); const canvas = document.createElement('canvas'); canvas.width = innerWidth * 2; canvas.height = innerHeight * 2; const context = canvas.getContext('2d')!; const paint = () => {context.fillStyle = '#c2410c'; context.fillRect(0,0,canvas.width,canvas.height); context.fillStyle = '#fff'; context.fillRect(40,40,200,120);}; paint(); const stream = canvas.captureStream(10); setInterval(paint,50); return stream;};
  });
  await open(page,'overview'); await page.getByRole('button',{name: 'Add page-wide comment',exact: true}).click();
  await page.getByRole('button',{name: 'Add screenshot or image',exact: true}).click(); await page.getByRole('button',{name: 'Screenshot',exact: true}).click(); await expect(page.getByRole('dialog',{name: 'Choose screenshot area'})).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog',{name: 'Choose screenshot area'})).toHaveCount(0); await expect(page.locator('.shot')).toHaveCount(0);
  await page.getByRole('button',{name: 'Add screenshot or image',exact: true}).click(); await page.getByRole('button',{name: 'Screenshot',exact: true}).click(); await page.getByRole('button',{name: 'Capture visible page',exact: true}).click();
  const first = page.getByRole('button',{name: /^View Screenshot 1 \(\d+ × \d+ · page render\)$/}); await expect(first).toBeVisible({timeout: 15000});
  const pixels = await first.locator('img').evaluate(async (image: HTMLImageElement) => {await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; const context = canvas.getContext('2d')!; context.drawImage(image,0,0); const data = context.getImageData(0,0,canvas.width,canvas.height).data, colors = new Set<number>(); for (let index = 0; index < data.length; index += 4 * 97) colors.add((data[index] << 16) | (data[index + 1] << 8) | data[index + 2]); return {width: image.naturalWidth,colors: colors.size};});
  expect(pixels.width).toBeGreaterThanOrEqual(1280); expect(pixels.colors).toBeGreaterThan(8); // a real render, not a blank frame
  await page.getByRole('button',{name: 'Remove Screenshot 1',exact: true}).click(); await expect(page.locator('.shot')).toHaveCount(0);
  await page.getByRole('button',{name: 'Add screenshot or image',exact: true}).click(); await page.getByRole('button',{name: 'Screenshot',exact: true}).click(); const overlay = page.getByRole('dialog',{name: 'Choose screenshot area'});
  await page.mouse.move(200,150); await page.mouse.down(); await page.mouse.move(600,450,{steps: 4}); await page.mouse.up(); await expect(overlay).toHaveCount(0);
  await expect(page.getByRole('button',{name: /^View Screenshot 1 \(\d+ × \d+ · page render\)$/})).toBeVisible({timeout: 15000});
  await expect(page.getByRole('button',{name: 'Exact capture',exact: true})).toHaveCount(0); // removed from the widget: users attach or paste their own image instead
  await page.getByRole('button',{name: 'Add screenshot or image',exact: true}).click(); const chooser = page.waitForEvent('filechooser'); await page.getByRole('button',{name: 'Attach image',exact: true}).click(); await (await chooser).setFiles({name: 'attached.png',mimeType: 'image/png',buffer: Buffer.from(png(1280,720))}); // not page.screenshot(): Playwright's own injected style trips the page CSP in WebKit
  await expect(page.getByRole('button',{name: /^View Screenshot 2 \(\d+ × \d+\)$/})).toBeVisible({timeout: 15000}); expect(await page.evaluate(() => (Reflect.get(window,'displayCalls') as () => number)())).toBe(0);
  const uploads: {status: number; body: {id: string; capture?: {method: string}}}[] = []; page.on('response',async response => {if (response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/playground/v2/attachments') uploads.push({status: response.status(),body: await response.json()});});
  await page.getByLabel('Your comment',{exact: true}).fill(`Screenshots ${browserName} ${Date.now()}`); const request = posted(page); await page.getByRole('button',{name: 'Post comment',exact: true}).click();
  const sent = (await request).postDataJSON(); await expect(page.getByText('Comment saved.',{exact: true})).toBeVisible();
  expect(uploads.map(item => item.status)).toEqual([201,201]); expect(sent.attachmentIds).toEqual(uploads.map(item => item.body.id)); expect(uploads.map(item => item.body.capture?.method)).toEqual(['dom',undefined]);
  const thumb = page.getByRole('button',{name: /^View Screenshot 2 from Alex Rivera/}); await expect(thumb).toBeVisible(); await expect(thumb.locator('img')).toHaveJSProperty('complete',true);
  await thumb.click(); const viewer = page.getByRole('dialog',{name: 'Screenshot 2 from Alex Rivera'}); await expect(viewer).toBeVisible(); await expect(page.getByRole('button',{name: 'Close screenshot',exact: true})).toBeFocused();
  expect(await viewer.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(1000); await page.keyboard.press('Escape'); await expect(viewer).toHaveCount(0); await expect(thumb).toBeFocused();
  await page.getByRole('button',{name: 'Transfer feedback',exact: true}).click(); await page.getByText('Choose what to include',{exact: true}).click(); await page.getByLabel('Current page only',{exact: true}).check(); await page.getByLabel('Include screenshot files',{exact: true}).check();
  const download = page.waitForEvent('download'); await page.getByRole('button',{name: 'Download JSON',exact: true}).click(); const snapshot = JSON.parse(await readFile(await (await download).path(),'utf8'));
  expect(snapshot.schema).toBe('huddle.feedback.v3'); const embedded = snapshot.attachments.filter((item: {id: string}) => sent.attachmentIds.includes(item.id)); expect(embedded).toHaveLength(2); for (const item of embedded) expect(Buffer.from(item.data,'base64').length).toBe(item.bytes);
  expect(await page.evaluate(() => Reflect.get(window,'cspViolations'))).toEqual([]);
});
test('basic hosts without the attachments capability show no capture controls',async ({page}) => {
  await page.goto(`${origin}/playground/app/overview?reviewer=alex&capabilities=basic`); await page.getByRole('button',{name: 'Expand feedback',exact: true}).click();
  await page.getByRole('button',{name: 'Add page-wide comment',exact: true}).click(); await expect(page.getByLabel('Your comment',{exact: true})).toBeVisible(); await expect(page.getByRole('button',{name: 'Screenshot',exact: true})).toHaveCount(0);
});
test('local review stores screenshots in IndexedDB and shows them after reload',async ({page,browserName}) => {
  await page.goto(`${examples}/local/?namespace=disposable-${randomUUID()}`); await page.getByRole('button',{name: 'Expand feedback',exact: true}).click();
  const start = page.getByRole('button',{name: /Start local review|Review locally|Continue/}).first(); if (await start.isVisible().catch(() => false)) await start.click();
  await page.getByRole('button',{name: 'Add page-wide comment',exact: true}).click(); await page.getByRole('button',{name: 'Add screenshot or image',exact: true}).click(); await page.getByRole('button',{name: 'Screenshot',exact: true}).click();
  await page.mouse.move(40,40); await page.mouse.down(); await page.mouse.move(500,300,{steps: 4}); await page.mouse.up();
  await expect(page.getByRole('button',{name: /^View Screenshot 1 /})).toBeVisible({timeout: 15000});
  await page.getByLabel('Your comment',{exact: true}).fill(`Local screenshot ${browserName}`); await page.getByRole('button',{name: 'Post comment',exact: true}).click(); await expect(page.getByText('Comment saved.',{exact: true})).toBeVisible();
  await page.reload(); await page.getByRole('button',{name: 'Expand feedback',exact: true}).click(); await page.getByRole('button',{name: new RegExp(`Local screenshot ${browserName}`)}).first().click();
  const thumb = page.getByRole('button',{name: /^View Screenshot 1 from /}); await expect(thumb.locator('img')).toHaveJSProperty('complete',true); expect(await thumb.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(400);
});
test('the packed local installer loads capture from huddle-capture.js under a strict host CSP',async ({page,browserName}) => {
  const fixture = JSON.parse(await readFile('output/browser-host/active.json','utf8')); if (fixture.schema !== 'huddle.browser.fixture.v2' || fixture.origin !== origin) throw new Error('Unverified disposable host.');
  const scripts: string[] = []; page.on('request',request => {if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname);});
  await page.addInitScript(() => {const violations: string[] = []; Reflect.set(window,'cspViolations',violations); document.addEventListener('securitypolicyviolation',event => violations.push(event.violatedDirective));});
  await page.goto(origin); await page.evaluate(() => Reflect.get(window,'fixtureDestroy')()); const nonce = await page.locator('meta[name="fixture-nonce"]').getAttribute('content');
  await page.evaluate(async nonce => {const script = document.createElement('script'); script.src = '/sdk/local-embed.js'; script.nonce = nonce!; script.dataset.local = ''; script.dataset.namespace = 'disposable-capture-' + crypto.randomUUID(); await new Promise<void>((done,fail) => {script.onload = () => done(); script.onerror = () => fail(new Error('Installer failed.')); document.head.append(script);});},nonce);
  await page.getByRole('button',{name: 'Expand feedback',exact: true}).click(); await page.getByRole('button',{name: 'Continue',exact: true}).click();
  await page.getByRole('button',{name: 'Add page-wide comment',exact: true}).click(); expect(scripts).not.toContain('/sdk/huddle-capture.js'); // loaded only when used
  await page.getByRole('button',{name: 'Add screenshot or image',exact: true}).click(); await page.getByRole('button',{name: 'Screenshot',exact: true}).click(); await page.getByRole('button',{name: 'Capture visible page',exact: true}).click();
  await expect(page.getByRole('button',{name: /^View Screenshot 1 \(\d+ × \d+ · page render\)$/})).toBeVisible({timeout: 15000}); expect(scripts.filter(path => path === '/sdk/huddle-capture.js')).toHaveLength(1);
  await page.getByLabel('Your comment',{exact: true}).fill(`Installer screenshot ${browserName}`); await page.getByRole('button',{name: 'Post comment',exact: true}).click(); await expect(page.getByText('Comment saved.',{exact: true})).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window,'cspViolations'))).toEqual([]);
});
