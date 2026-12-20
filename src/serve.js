import { mkdirSync } from 'node:fs';
import { withFileLock } from '@future-agi/omega-core';
import { openStudio } from './studio.js';

const demo = process.argv.includes('--demo');
const dir = demo ? 'runs/demo' : 'runs/operator';
mkdirSync(dir, {recursive:true,mode:0o700});
await withFileLock(dir + '/operator.lock', async () => {
  const app = await openStudio({dir,port:demo ? 4321 : 4320,live:!demo});
  console.log('ApexRelRec · ' + app.url);
  await new Promise(resolve => {
    process.once('SIGTERM',resolve);
    process.once('SIGINT',resolve);
  });
  await app.close();
}, {staleMs:Infinity});
