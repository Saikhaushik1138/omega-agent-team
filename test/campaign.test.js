import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { campaign, credit } from '../src/campaign.js';
import { forecast, diagnose } from '../src/diagnosis.js';

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'apex-shift-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('timing excludes suspend, clock jumps and backwards time', () => {
  assert.equal(credit(10000, 9998), 9998);
  assert.equal(credit(3600000, 10), 0);
  assert.equal(credit(1000, 60000), 0);
  assert.equal(credit(-10, 2000), 0);
});

test('learn load curve from prior observations and prioritize integrity', () => {
  const samples = [2,4,6,8,12].map(width => ({ width, before: { p95: 35 * width } }));
  assert.equal(forecast([], 8), null);
  assert.equal(forecast(Array(5).fill(samples[0]), 8), null);
  const model = forecast(samples, 8);
  assert.equal(model.expected, 280);
  const normal = { count: 24, p95: 35 };
  const data = { normal, before: { count: 24, p95: 400 }, after: normal };
  assert.equal(diagnose(data, model), 'unexpected slowdown');
  assert.equal(diagnose({ ...data, verdict: 'rollback' }, model), 'recovery failed');
  assert.equal(diagnose({ ...data, after: { count: 24, incorrect: 1 } }, model), 'integrity failure');
  assert.equal(diagnose(data, null), 'light load');
});

test('resume preserves trials and excludes downtime', async t => {
  const dir = folder(t);
  const first = await campaign(dir, { once: true });
  assert.equal(first.status, 'paused');
  assert.equal(first.trials.length, 1);
  const second = await campaign(dir, { once: true });
  assert.equal(second.resumes, 1);
  assert.equal(second.startedAt, first.startedAt);
  assert.equal(second.trials.length, 1);
  assert.equal(JSON.parse(readFileSync(join(dir,'activity.jsonl'))).cycle, 1);
  assert.match(readFileSync(join(dir,'morning.md'),'utf8'), /1 completed trials/);
});

test('resource stop persists and prevents automatic retry', async t => {
  const dir = folder(t);
  await assert.rejects(campaign(dir, { check: () => { throw new Error('Resource limit'); } }), /Resource limit/);
  assert.equal((await campaign(dir)).status, 'halted');
});

test('audit cross-checks local events and refuses a premature final export', async t => {
  const { audit, validateShift } = await import('../src/evidence.js');
  const dir = folder(t);
  const state = await campaign(dir, { once: true });
  const result = audit(dir);
  assert.equal(result.complete, false);
  assert.equal(result.rows[0].steps.length, 5);
  const trial = state.trials[0];
  const log = join(dir, 'trial-1', trial.startedAt.replaceAll(':','-') + '.jsonl');
  const events = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.throws(() => validateShift({ ...state, status: 'complete' }, () => events), /six-hour/);
  assert.throws(() => validateShift(state, () => events.filter(e => e.nodeId !== 'observer')), /Omega steps/);
  assert.throws(() => validateShift(state, () => [...events, {kind: 'capacity.selected'}]), /capacity selection/);
  trial.after.incorrect = 1;
  assert.throws(() => validateShift(state, () => events), /integrity/);
});
