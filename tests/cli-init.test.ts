import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {describe,expect,it,vi} from 'vitest';
import {accessModes,comparison,frameworks,generate,main,storageOptions,type Access,type Framework,type Storage} from '../packages/host/src/cli';

const root = resolve(import.meta.dirname,'..');
describe('huddle init',() => {
  it('lists every storage option with pros and cons, and the docs page covers each one',async () => {
    const text = comparison(), docs = await readFile(join(root,'docs/storage-options.md'),'utf8');
    for (const [id,option] of Object.entries(storageOptions)) {expect(text).toContain(`[${id}]`); expect(option.pros.length).toBeGreaterThan(0); expect(option.cons.length).toBeGreaterThan(0); expect(docs).toContain(`--storage ${id}`);}
  });
  it('generates wiring that typechecks for every framework and storage combination',async () => {
    const dir = await mkdtemp(join(root,'output-cli-')); // inside the repo so TypeScript resolves installed drivers and frameworks
    try {
      const includes: string[] = [];
      for (const framework of Object.keys(frameworks) as Framework[]) for (const storage of Object.keys(storageOptions) as Storage[]) for (const access of Object.keys(accessModes) as Access[]) for (const [name,content] of Object.entries(generate(framework,storage,access))) {
        const sub = join(dir,`${framework}-${storage}-${access}`); await (await import('node:fs/promises')).mkdir(sub,{recursive: true}); await writeFile(join(sub,name),content); includes.push(join(sub,name));
      }
      await writeFile(join(dir,'tsconfig.json'),JSON.stringify({compilerOptions: {target: 'ES2024',module: 'ESNext',moduleResolution: 'Bundler',strict: true,noEmit: true,skipLibCheck: true,types: ['node'],paths: {'@huddle/shared': [join(root,'packages/shared/src/index.ts')],'@huddle/host': [join(root,'packages/host/src/store.ts')],'@huddle/host/*': [join(root,'packages/host/src/*.ts')],'@huddle/browser': [join(root,'packages/browser/src/index.ts')],'@huddle/browser/*': [join(root,'packages/browser/src/*.ts')]}},include: includes}));
      execFileSync(join(root,'node_modules/.bin/tsc'),['-p',join(dir,'tsconfig.json')],{stdio: 'pipe'});
    } catch (error) {throw new Error(String((error as {stdout?: Buffer}).stdout ?? error),{cause: error});}
    finally {await rm(dir,{recursive: true,force: true});}
  },120000);
  it('writes files, fails closed on authorization and refuses to overwrite without --force',async () => {
    const dir = await mkdtemp(join(tmpdir(),'huddle-init-')), log = vi.spyOn(console,'log').mockImplementation(() => {});
    try {
      await main(['init','--framework','express','--storage','s3'],dir); const storage = await readFile(join(dir,'huddle/storage.ts'),'utf8');
      expect(storage).toContain("'unauthenticated'"); expect(storage).toContain('installS3'); expect(await readFile(join(dir,'huddle/express.ts'),'utf8')).toContain('createExpressMiddleware');
      await expect(main(['init','--framework','express','--storage','s3'],dir)).rejects.toThrow('--force'); await main(['init','--framework','next','--storage','github','--force'],dir);
      await expect(main(['init','--framework','rails','--storage','s3'],dir)).rejects.toThrow('Unknown framework'); await expect(main(['init','--framework','next','--storage','dynamo'],dir)).rejects.toThrow('Unknown storage'); await expect(main(['init','--framework','next','--storage','sqlite','--access','public'],dir)).rejects.toThrow('Unknown access');
      await main(['init','--framework','next','--storage','sqlite','--access','open','--dir','open'],dir); expect(await readFile(join(dir,'open/storage.ts'),'utf8')).toContain('openReview('); expect(await readFile(join(dir,'open/client.ts'),'utf8')).toContain('createOpenOptions(');
      expect(log.mock.calls.flat().join('\n')).toContain('HUDDLE_CURSOR_SECRET');
    } finally {log.mockRestore(); await rm(dir,{recursive: true,force: true});}
  });
});
