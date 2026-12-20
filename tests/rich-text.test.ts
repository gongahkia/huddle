// @vitest-environment jsdom
import {expect,it} from 'vitest';
import {parse,parseInline,renderRichText,safeHref} from '../packages/browser/src/rich-text';

const html = (source: string) => renderRichText(source).innerHTML;
it('renders the markdown-lite subset as a fixed element tree',() => {
  expect(html('**Bold** and *italic* and _also_ with `code`')).toBe('<p><strong>Bold</strong> and <em>italic</em> and <em>also</em> with <code>code</code></p>');
  expect(html('- one\n- **two**\n\n1. first\n2. second')).toBe('<ul><li>one</li><li><strong>two</strong></li></ul><ol><li>first</li><li>second</li></ol>');
  expect(html('```\nconst a = 1 < 2;\n```')).toBe('<pre><code>const a = 1 &lt; 2;</code></pre>');
  expect(html('line one\nline two\n\nnext paragraph')).toBe('<p>line one\nline two</p><p>next paragraph</p>');
  expect(html('[docs](https://example.test/a?b=1) and [mail](mailto:team@example.test)')).toBe('<p><a href="https://example.test/a?b=1" target="_blank" rel="noopener noreferrer nofollow">docs</a> and <a href="mailto:team@example.test" target="_blank" rel="noopener noreferrer nofollow">mail</a></p>');
  expect(html('snake_case_name and 2*3*4 \\*literal\\*')).toBe('<p>snake_case_name and 2<em>3</em>4 *literal*</p>');
});
it('never interprets HTML and drops unsafe link protocols',() => {
  const attacks = ['<img src=x onerror=alert(1)>','<script>alert(1)</script>','[x](javascript:alert(1))','[x](JaVaScRiPt:alert(1))','[x](data:text/html,<script>alert(1)</script>)','[x](vbscript:msgbox)','[x](https://user:pass@example.test/)','[x](/relative)','**<b onclick=alert(1)>bold</b>**','`<svg onload=alert(1)>`','```\n<iframe src=javascript:alert(1)>\n```','[<img src=x onerror=alert(1)>](https://example.test)'];
  for (const source of attacks) {
    const root = renderRichText(source);
    for (const element of root.querySelectorAll('*')) {
      expect(['P','STRONG','EM','CODE','PRE','UL','OL','LI','A']).toContain(element.tagName);
      for (const attribute of element.attributes) expect(['href','target','rel']).toContain(attribute.name);
      if (element instanceof HTMLAnchorElement) expect(['http:','https:','mailto:']).toContain(new URL(element.href).protocol);
    }
    expect(root.querySelectorAll('img,script,svg,iframe,b')).toHaveLength(0);
  }
  expect(renderRichText('[x](javascript:alert(1))').textContent).toBe('[x](javascript:alert(1))');
  expect(safeHref('javascript:alert(1)')).toBeUndefined(); expect(safeHref('https://a:b@example.test')).toBeUndefined(); expect(safeHref('mailto:a@example.test')).toBe('mailto:a@example.test');
});
it('bounds nesting and adversarial input',() => {
  const deep = '*'.repeat(5000)+'x'+'*'.repeat(5000), started = performance.now();
  expect(renderRichText(deep).textContent!.length).toBeGreaterThan(0);
  renderRichText('**a '.repeat(20000)); renderRichText('[a'.repeat(20000)); renderRichText('`'.repeat(50000)); renderRichText('_a '.repeat(30000));
  expect(performance.now() - started).toBeLessThan(5000);
  let nested: ReturnType<typeof parseInline> = parseInline('**_*`x`*_**'); let levels = 0; while (nested[0] && 'c' in nested[0]) {nested = nested[0].c; levels++;} expect(levels).toBeLessThanOrEqual(5);
  expect(parse('```\nunterminated')).toEqual([{t: 'pre',v: 'unterminated'}]);
});
