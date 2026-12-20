import {CollaborationError,type AttachmentRef} from './collaboration';
// Header-only image sniffing: magic bytes, dimensions and a structural end check. Pixels are never decoded.
export type ImageInfo = {contentType: AttachmentRef['contentType']; width: number; height: number};
const invalid = () => new CollaborationError('validation','Attachments must be complete PNG, JPEG or WebP images.');
const ascii = (b: Uint8Array,at: number,text: string) => [...text].every((c,i) => b[at+i] === c.charCodeAt(0));
const be16 = (b: Uint8Array,at: number) => (b[at] << 8) | b[at+1], be32 = (b: Uint8Array,at: number) => ((b[at] << 24) >>> 0) + (b[at+1] << 16) + (b[at+2] << 8) + b[at+3];
const le16 = (b: Uint8Array,at: number) => b[at] | (b[at+1] << 8), le24 = (b: Uint8Array,at: number) => b[at] | (b[at+1] << 8) | (b[at+2] << 16);
export function sniffImage(b: Uint8Array): ImageInfo {
  let info: ImageInfo | undefined;
  if (b.length >= 45 && [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a].every((v,i) => b[i] === v) && be32(b,8) === 13 && ascii(b,12,'IHDR') && ascii(b,b.length-8,'IEND')) info = {contentType: 'image/png',width: be32(b,16),height: be32(b,20)};
  else if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) break; const marker = b[i+1];
      if (marker === 0xff) {i++; continue;} // fill byte
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {i += 2; continue;}
      if (marker === 0xd9 || marker === 0xda) break; // no frame header before scan data
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4,0xc8,0xcc].includes(marker)) {info = {contentType: 'image/jpeg',width: be16(b,i+7),height: be16(b,i+5)}; break;}
      i += 2 + be16(b,i+2);
    }
    if (info && !(b[b.length-2] === 0xff && b[b.length-1] === 0xd9)) info = undefined;
  } else if (b.length >= 30 && ascii(b,0,'RIFF') && ascii(b,8,'WEBP') && le24(b,4) + b[7] * 0x1000000 + 8 === b.length) {
    if (ascii(b,12,'VP8 ') && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) info = {contentType: 'image/webp',width: le16(b,26) & 0x3fff,height: le16(b,28) & 0x3fff};
    else if (ascii(b,12,'VP8L') && b[20] === 0x2f) info = {contentType: 'image/webp',width: 1 + (((b[22] & 0x3f) << 8) | b[21]),height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6))};
    else if (ascii(b,12,'VP8X')) info = {contentType: 'image/webp',width: 1 + le24(b,24),height: 1 + le24(b,27)};
  }
  if (!info || info.width < 1 || info.height < 1 || info.width > 100000 || info.height > 100000) throw invalid();
  return info;
}
