import {deflateSync} from 'node:zlib';
// Disposable test images: a real decodable PNG and header-faithful JPEG/WebP containers.
const crcTable = Array.from({length: 256},(_,n) => {let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;});
const crc = (bytes: Buffer) => {let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;};
const chunk = (type: string,data: Buffer) => {const head = Buffer.alloc(8); head.writeUInt32BE(data.length,0); head.write(type,4,'ascii'); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type,'ascii'),data])),0); return Buffer.concat([head,data,tail]);};
export function png(width = 4,height = 3,rgb: [number,number,number] = [23,95,76]): Uint8Array {
  const header = Buffer.alloc(13); header.writeUInt32BE(width,0); header.writeUInt32BE(height,4); header[8] = 8; header[9] = 2;
  const rows = Buffer.concat(Array.from({length: height},() => Buffer.from([0,...Array.from({length: width},() => rgb).flat()])));
  return new Uint8Array(Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
}
export function noisyPng(width: number,height: number): Uint8Array { // incompressible pixels for size-limit tests
  const header = Buffer.alloc(13); header.writeUInt32BE(width,0); header.writeUInt32BE(height,4); header[8] = 8; header[9] = 2;
  const rows = Buffer.concat(Array.from({length: height},() => Buffer.from([0,...Array.from({length: width * 3},() => Math.floor(Math.random() * 256))])));
  return new Uint8Array(Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
}
export function jpeg(width = 640,height = 480): Uint8Array {
  return new Uint8Array([0xff,0xd8,0xff,0xe0,0,16,0x4a,0x46,0x49,0x46,0,1,1,0,0,1,0,1,0,0,0xff,0xc0,0,11,8,height >> 8,height & 0xff,width >> 8,width & 0xff,1,1,0x11,0,0xff,0xda,0,8,1,1,0,0,0x3f,0,0x12,0x34,0xff,0xd9]);
}
const riff = (body: number[]) => {const size = body.length + 4; return new Uint8Array([0x52,0x49,0x46,0x46,size & 0xff,(size >> 8) & 0xff,(size >> 16) & 0xff,size >>> 24,0x57,0x45,0x42,0x50,...body]);};
export const webpLossy = (w = 300,h = 200) => riff([0x56,0x50,0x38,0x20,10,0,0,0,0,0,0,0x9d,0x01,0x2a,w & 0xff,(w >> 8) & 0x3f,h & 0xff,(h >> 8) & 0x3f]);
export const webpLossless = (w = 300,h = 200) => {const a = w - 1,b = h - 1; return riff([0x56,0x50,0x38,0x4c,5,0,0,0,0x2f,a & 0xff,((a >> 8) & 0x3f) | ((b & 0x3) << 6),(b >> 2) & 0xff,(b >> 10) & 0x0f,0,0,0,0,0,0]);};
export const webpExtended = (w = 1920,h = 1080) => {const a = w - 1,b = h - 1; return riff([0x56,0x50,0x38,0x58,10,0,0,0,0,0,0,0,a & 0xff,(a >> 8) & 0xff,a >> 16,b & 0xff,(b >> 8) & 0xff,b >> 16,0,0]);};
