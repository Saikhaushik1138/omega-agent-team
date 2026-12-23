import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { openStudio } from '../src/studio.js';
import { watcher } from '../src/nightwatch.js';
import { handoff } from './handoff.mjs';

const scenarios = ['surge', 'slow', 'crash', 'rollback'];

async function request(url, path, options = {}, timeout = 7000) {
  const response = await fetch(`${url}/api/${path}`, {
    ...options,
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return response;
}

async function drill(url, scenario) {
  await request(url, 'drill', {
    method: 'POST',
    headers: {
      Origin: url,
      'X-Apex': 'run',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ scenario }),
  });

  const deadline = Date.now() + 110_000;
  while (Date.now() < deadline) {
    await sleep(450);
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const response = await request(url, 'status', {}, Math.min(7000, remaining));
    const status = await response.json();
    if (status.busy === false) return status.last;
  }
  throw new Error(`Drill timed out: ${scenario}`);
}

function validate(row, scenario, seen) {
  if (row?.scenario !== scenario || row.gate !== 'PASSED') {
    throw new Error(`Drill failed or returned a stale result: ${scenario}`);
  }
  if (typeof row.proposal !== 'string' || !row.proposal.startsWith('Tirion')) {
    throw new Error(`Missing Tirion proposal: ${scenario}`);
  }
  const record = JSON.stringify(row);
  if (seen.has(record)) throw new Error(`Repeated drill record: ${scenario}`);
  seen.add(record);
}

async function automate(url, dir) {
  const rows = [];
  const seen = new Set();
  for (const scenario of scenarios) {
    const row = await drill(url, scenario);
    validate(row, scenario, seen);
    rows.push(row);
    const timing = [row.before, row.after, row.restored].filter(Boolean)
      .map(m => m.offline ? 'offline' : m.p95 + ' ms').join(' -> ');
    console.log(scenario, row.verdict, row.proposal, timing);
  }

  const { metrics, advice } = await handoff(rows);
  const report = JSON.stringify({ metrics, advice }, null, 2);
  const records = rows.map((row) => JSON.stringify(row)).join('\n');
  const options = { mode: 0o600, flag: 'wx' };
  writeFileSync(`${dir}/handoff.json`, `${report}\n`, options);
  writeFileSync(`${dir}/drills.jsonl`, `${records}\n`, options);
  console.log(advice);
}

function waitForSignal() {
  return new Promise((resolve) => {
    function stop() {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve();
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--auto')) {
    throw new Error('Usage: node demo/live.mjs [--auto]');
  }

  mkdirSync('runs', { recursive: true });
  if (await watcher('runs/operator', () => {}).gate() !== 'PASSED') {
    throw new Error('Run npm run quality first');
  }

  const dir = mkdtempSync('runs/showcase-');
  console.log(`Demo directory: ${dir}`);
  copyFileSync('runs/operator/quality.json', `${dir}/quality.json`);
  console.log('Fresh calls may consume Tirion credits.');

  const automatic = args.includes('--auto');
  const app = await openStudio({ dir, port: automatic ? 0 : 4322, live: true });
  try {
    console.log(`${app.url}/#recovery`);
    if (automatic) await automate(app.url, dir);
    else await waitForSignal();
  } finally {
    await app.close();
  }
}

await main();
