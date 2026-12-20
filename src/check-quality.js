import { mkdirSync } from 'node:fs';
import { watcher } from './nightwatch.js';
mkdirSync('runs/operator',{recursive:true,mode:0o700});
const guard = watcher('runs/operator',console.log);
await guard.run();
const result = guard.status();
console.table(result);
if (await guard.gate() !== 'PASSED') process.exitCode = 1;
