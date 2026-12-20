import { rehearse } from './apex.js';

const result = await rehearse('runs/apex', checkpoint => {
  if (process.argv.includes('--interrupt') && checkpoint.nextNodeIds.includes('verifier')) {
    console.log('Capacity saved. Stopping before verification. Run npm run apex to resume.');
    process.exit(75);
  }
});
console.table({ normal: result.normal, burst: result.before, replay: result.after });
console.log(result.startedAt, result.verdict, result.workers, 'workers · reports in runs/apex');
