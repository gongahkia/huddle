// Proves the oldest supported Node can run the built host package: dev server, SQLite storage and the agent tools. Run after pnpm build.
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const directory = await mkdtemp(join(tmpdir(),'huddle-floor-')), agent = spawn(process.execPath,['packages/host/dist/cli.js','mcp','--port','4744','--file',join(directory,'feedback.sqlite')],{stdio: ['pipe','pipe','inherit']}); let text = '';
agent.stdout.on('data',part => {text += part;}); agent.stdin.end(JSON.stringify({jsonrpc: '2.0',id: 1,method: 'tools/call',params: {name: 'list_feedback',arguments: {}}}) + '\n');
const status = await new Promise(done => agent.once('exit',done)); await rm(directory,{recursive: true,force: true});
if (status !== 0 || !text.includes('No unresolved feedback')) throw new Error(`Node ${process.version} could not run the host package: ${text}`);
for (const entry of ['store','http','next','express','fastify','postgres','mysql','mongodb','s3','git','open','notify']) await import(`../packages/host/dist/${entry}.js`);
console.log(`Host package runs on Node ${process.version}.`);
