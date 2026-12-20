import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { audit } from './evidence.js';
import { replaceFile } from './store.js';

function publish(rows, activeMs) {
  const flagged = rows.filter(row => !['light load', 'worker queue'].includes(row.diagnosis));
  const kept = rows.filter(row => row.verdict === 'keep');
  const avg = key => Math.round(kept.reduce((sum, row) => sum + row[key].p95, 0) / kept.length);
  const report = [
    '# ApexRelRec · Verified shift', '',
    'First trial ' + rows[0].startedAt + ' · last trial ended ' + rows.at(-1).endedAt,
    'Monitored seconds including scheduled waits: ' + Math.floor(activeMs / 1000),
    'Trials: ' + rows.length + '. Correct synthetic responses: ' + rows.length * 72 + '.',
    'Capacity increases retained: ' + kept.length + '. Flagged trials: ' + flagged.length + '.',
    kept.length ? 'Mean p95 across retained trials: ' + avg('before') + ' ms before, ' + avg('after') + ' ms after.' : 'No changes retained.',
    '', flagged.length ? 'Investigate the following trials before changing capacity.' : 'Continue monitoring during the next rehearsal.',
    ...flagged.map(row => '- Trial ' + row.cycle + ' · ' + row.diagnosis),
    '', 'Local synthetic workload only. The log records completion times for each Omega step.', '',
  ];
  mkdirSync('runs/submission', { recursive: true, mode: 0o700 });
  replaceFile('runs/submission/shift.jsonl', rows.map(row => JSON.stringify(row) + '\n').join(''));
  replaceFile('runs/submission/report.md', report.join('\n'));
}

async function exportShift() {
  const wait = process.argv.includes('--wait');
  for (;;) {
    const { complete, rows, activeMs, status } = audit('runs/shift');
    if (complete) {
      publish(rows, activeMs);
      console.log('Verified export in runs/submission');
      return;
    }
    if (!wait || status === 'halted') {
      console.log(rows.length, 'verified trials;', status, '— no final export yet.');
      if (status === 'halted') process.exitCode = 1;
      return;
    }
    await sleep(60000);
  }
}
await exportShift();
