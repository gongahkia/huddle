// @vitest-environment jsdom
import {beforeEach, describe, expect, it} from 'vitest';
import {buildAnchor, opaque, pathOf, regionAnchor, resolveAnchor, pageAnchor, pickTarget, selectorFor, viewportRect} from '../packages/browser/src/anchor';
beforeEach(() => {document.body.innerHTML = ''; Element.prototype.getBoundingClientRect = function () {return {width: this.hasAttribute('hidden') ? 0 : 100, height: 20, top: 0, left: 0} as DOMRect;};});
const make = (selector: string) => buildAnchor(document.querySelector(selector)!, {x: .3, y: .4, quote: 'sample'});
describe('portable anchors', () => {
 it('tracks stable targets when siblings are inserted', () => {document.body.innerHTML = '<section><button id="save">Save</button></section>'; const a = make('button'); document.querySelector('section')!.prepend(document.createElement('p')); expect(resolveAnchor(a).state).toBe('ok'); expect(a.quote).toBe('sample');});
 it('relocates only a unique label with its original context', () => {document.body.innerHTML = '<section><h2>Profile</h2><button>Save</button></section><section><h2>Billing</h2><button>Save</button></section>'; const a = make('section:nth-child(2) button'); document.body.prepend(document.createElement('section')); expect(resolveAnchor(a).state).toBe('relocated'); expect(resolveAnchor(a).element?.parentElement?.textContent).toContain('Billing');});
 it('refuses ambiguous repeated labels even when a structural path still exists', () => {document.body.innerHTML = '<button>Save</button><button>Save</button>'; expect(resolveAnchor(make('button')).state).toBe('ambiguous');});
 it('reports changed, hidden, removed and malformed targets', () => {document.body.innerHTML = '<button id="save">Save</button>'; const a = make('button'); document.querySelector('button')!.textContent = 'Submit'; expect(resolveAnchor(a).state).toBe('changed'); document.querySelector('button')!.setAttribute('hidden', ''); expect(resolveAnchor(a).state).toBe('hidden'); document.body.innerHTML = ''; expect(resolveAnchor(a).state).toBe('missing'); expect(resolveAnchor({...a, selector: '[[['}).state).toBe('missing');});
 it('ignores generated identifiers and excludes its own interface', () => {document.body.innerHTML = '<div id=":r1:"><button>Go</button></div>'; expect(selectorFor(document.querySelector('button')!)).not.toContain(':r1:'); const a = make('button'); document.body.innerHTML = '<div data-huddle-root><button>Go</button></div>'; expect(resolveAnchor(a).state).toBe('missing'); expect(resolveAnchor(pageAnchor()).state).toBe('ok');});
 it('picks the control around an icon', () => {document.body.innerHTML = '<button><span>Go</span></button>'; expect(pickTarget(document.querySelector('span')!).tagName).toBe('BUTTON');});
 it('pins inside open shadow roots with a host selector path', () => {
  document.body.innerHTML = '<app-shell id="shell"></app-shell><app-shell></app-shell>'; const root = document.getElementById('shell')!.attachShadow({mode: 'open'}); root.innerHTML = '<p>Intro</p><section><button>Pay now</button></section>';
  const button = root.querySelector('button')!, a = {...buildAnchor(button, {x: .5, y: .5}), ...pathOf(button)}; expect(a.shadowHosts).toEqual(['[id="shell"]']); expect(a.selector).toBe('section:nth-of-type(1) > button:nth-of-type(1)');
  expect(resolveAnchor(a).element).toBe(button); expect(resolveAnchor(a).state).toBe('ok');
  document.getElementById('shell')!.remove(); expect(resolveAnchor(a).state).toBe('missing');
 });
 it('pins inside same-origin iframes and converts their geometry to the mounting viewport', () => {
  document.body.innerHTML = '<iframe id="app"></iframe>'; const frame = document.querySelector('iframe')!, inner = frame.contentDocument!; inner.body.innerHTML = '<main><button data-testid="buy">Buy</button></main>';
  const button = inner.querySelector('button')!, path = pathOf(button)!; expect(path.frames).toEqual(['[id="app"]']);
  const a = {...buildAnchor(button, {x: .2, y: .2}), ...path}; expect(resolveAnchor(a).element).toBe(button); expect(resolveAnchor({...a, frames: ['#missing']}).state).toBe('missing');
  Object.defineProperty(frame, 'clientLeft', {value: 2}); Object.defineProperty(frame, 'clientTop', {value: 3}); Object.defineProperty(frame, 'clientWidth', {value: 90}); Object.defineProperty(frame, 'clientHeight', {value: 15});
  frame.getBoundingClientRect = () => ({left: 10, top: 20, width: 100, height: 20} as DOMRect);
  expect(viewportRect(button)).toMatchObject({left: 12, top: 23, clip: {left: 12, top: 23, right: 102, bottom: 38}});
 });
 it('makes region pins for opaque targets and resolves them against their container', () => {
  document.body.innerHTML = '<canvas id="chart"></canvas><video></video><iframe></iframe><x-closed></x-closed><button>Plain</button>';
  for (const selector of ['canvas', 'video', 'x-closed']) expect(opaque(document.querySelector(selector)!)).toBe(true);
  expect(opaque(document.querySelector('iframe')!)).toBe(false); expect(opaque(document.querySelector('button')!)).toBe(false);
  const a = regionAnchor(document.querySelector('canvas')!, {x: .25, y: .5, width: .9, height: .2})!; expect(a).toMatchObject({kind: 'region', selector: '[id="chart"]', x: .25, y: .5, region: {width: .75, height: .2}});
  expect(resolveAnchor(a).element).toBe(document.querySelector('canvas')); expect(resolveAnchor({...a, selector: 'body'}).element).toBe(document.body);
 });
});
it('reads a srcdoc frame even when its unused src fallback is on another origin',async () => {
  const {frameDocument} = await import('../packages/browser/src/anchor'), frame = document.createElement('iframe'); document.body.append(frame); const inner = frame.contentDocument;
  frame.setAttribute('src','https://other.example/fallback'); expect(frameDocument(frame)).toBeNull(); frame.setAttribute('srcdoc','<h1>Hi</h1>'); expect(frameDocument(frame)).not.toBeNull(); expect(inner).not.toBeNull();
});
