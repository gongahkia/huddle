import {expect,it} from 'vitest';
import {sniffImage} from '../packages/shared/src/image';
import {jpeg,png,webpExtended,webpLossless,webpLossy} from './fixtures/images';
it('reads PNG, JPEG and WebP (lossy, lossless, extended) types and dimensions from headers',() => {
  expect(sniffImage(png(4,3))).toEqual({contentType: 'image/png',width: 4,height: 3});
  expect(sniffImage(jpeg(640,480))).toEqual({contentType: 'image/jpeg',width: 640,height: 480});
  expect(sniffImage(webpLossy(300,200))).toEqual({contentType: 'image/webp',width: 300,height: 200});
  expect(sniffImage(webpLossless(301,203))).toEqual({contentType: 'image/webp',width: 301,height: 203});
  expect(sniffImage(webpExtended(1920,1080))).toEqual({contentType: 'image/webp',width: 1920,height: 1080});
});
it('rejects other formats, truncation, spoofed magic bytes and impossible dimensions',() => {
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), gif = new TextEncoder().encode('GIF89a\x01\x00\x01\x00');
  const truncated = png().slice(0,-12), jpegNoEnd = jpeg().slice(0,-2), webpWrongSize = webpLossy().slice(0,-1), zero = png(1,1); new DataView(zero.buffer).setUint32(16,0);
  const html = new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,...new TextEncoder().encode('<html><script>alert(1)</script></html>')]);
  for (const bytes of [svg,gif,truncated,jpegNoEnd,webpWrongSize,zero,html,new Uint8Array()]) expect(() => sniffImage(bytes)).toThrow(/PNG, JPEG or WebP/);
});
