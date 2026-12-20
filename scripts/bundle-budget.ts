import {readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {dirname,resolve} from 'node:path';
const meta = JSON.parse(await readFile('output/build/browser-meta.json','utf8')) as {outputs: Record<string,{imports: {path: string; kind?: string; external?: boolean}[]}>};
const outputs = new Map(Object.entries(meta.outputs).map(([path,value]) => [resolve(path),value]));
const lazy = new Set<string>(); // dynamic imports (screenshot capture) load on demand and are reported separately
async function graph(path: string, seen = new Set<string>()): Promise<number> {
 path = resolve(path); if (seen.has(path)) return 0; seen.add(path);
 const record = outputs.get(path); let bytes = gzipSync(await readFile(path)).byteLength;
 for (const dependency of record?.imports || []) {if (dependency.kind === 'dynamic-import') {lazy.add(resolve(dependency.path)); continue;} if (dependency.external) throw new Error(`Core unexpectedly requires ${dependency.path}`); const target = outputs.has(resolve(dependency.path)) ? resolve(dependency.path) : resolve(dirname(path),dependency.path); bytes += await graph(target,seen);}
 return bytes;
}
for (const file of ['dist/public/embed.js','packages/browser/dist/huddle.js','packages/browser/dist/http.js','packages/browser/dist/local.js','dist/public/local-embed.js']) {const bytes = await graph(file); console.log(`${file}: ${bytes} bytes gzip including shared chunks (budget 76800)`); if (bytes > 75 * 1024) throw new Error('Widget exceeds 75 KiB gzip.');}

const localGraph=new Set<string>();const combined=await graph('packages/browser/dist/huddle.js',localGraph)+await graph('packages/browser/dist/local.js',localGraph);console.log(`Local widget complete ESM graph: ${combined} bytes gzip (budget 76800)`);if(combined>75*1024)throw new Error('Local widget exceeds 75 KiB gzip.');
for(const path of lazy){const bytes=await graph(path,new Set());console.log(`lazy ${path.split('/').slice(-2).join('/')}: ${bytes} bytes gzip (loaded on demand, outside the core budget)`);if(bytes>20*1024)throw new Error('Lazy chunk exceeds 20 KiB gzip.');}
{const bytes=gzipSync(await readFile('dist/public/huddle-capture.js')).byteLength,embedded=(await readFile('dist/public/local-embed.js','utf8')).includes('foreignObject');console.log(`separate dist/public/huddle-capture.js: ${bytes} bytes gzip (loaded on demand by local-embed.js)`);if(embedded)throw new Error('local-embed.js unexpectedly inlines screenshot capture.');if(bytes>20*1024)throw new Error('Separate capture script exceeds 20 KiB gzip.');}

{const embed=await readFile('dist/public/local-embed.js','utf8');for(const [file,marker] of [['huddle-flows.js','huddle-flow-name'],['huddle-transfers.js','Pause transfer'],['huddle-mentions.js','huddle-mention-suggestions']] as const){const bytes=gzipSync(await readFile('dist/public/'+file)).byteLength;console.log(`separate dist/public/${file}: ${bytes} bytes gzip (loaded on demand by local-embed.js)`);if(embed.includes(marker))throw new Error(`local-embed.js unexpectedly inlines ${file}.`);if(bytes>20*1024)throw new Error(`${file} exceeds 20 KiB gzip.`);}}
