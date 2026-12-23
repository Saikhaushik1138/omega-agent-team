import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handoff, validate } from './handoff.mjs';

const records = () => readFileSync(new URL('../runs/reviewed/drills.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map(line => JSON.parse(line));

test('Omega gives Tirion only the four verified summaries and returns its advice', async () => {
  const rows = records();
  rows[1].extra = 'never-send';
  let calls = 0;
  const answer = await handoff(rows, async metrics => {
    calls++;
    assert.equal(JSON.stringify(metrics).includes('never-send'), false);
    return 'Check the database response times.';
  });
  assert.equal(calls, 1);
  assert.equal(answer.advice, 'Check the database response times.');
  assert.deepEqual(answer.metrics.map(m => m.correct), [24, 24, 24, 24]);
  assert.deepEqual(answer.metrics.map(m => m.source), ['fresh','fresh','fresh','cached']);
  assert.equal(answer.metrics[2].beforeMs, null);
  assert.equal(answer.metrics[3].finalMs, rows[3].restored.p95);
  assert.equal(answer.metrics[3].trialMs, rows[3].after.p95);
});

test('missing, duplicated, unverified and entirely cached evidence cannot pass', () => {
  assert.throws(() => validate(records().slice(1)));
  for (const alter of [
    r => { r[0] = r[1]; },
    r => { r[0].after.incorrect = 1; },
    r => { r[1].certified = true; },
    r => { r[2].gate = 'BLOCKED'; },
    r => { r[2].verdict = 'keep'; },
    r => { r[3].restored = null; },
    r => { r[1].proposal = 'Sandbox policy'; },
    r => { for (const row of r) row.proposal = 'Tirion cached · test'; },
  ]) {
    const rows = records();
    alter(rows);
    assert.throws(() => validate(rows));
  }
});

test('bad evidence prevents a model call and non-text output stops the workflow', async () => {
  const ask = test.mock.fn(async () => '<script>bad</script>');
  await assert.rejects(handoff([], ask));
  assert.equal(ask.mock.callCount(), 0);
  await assert.rejects(handoff(records(), ask));
  assert.equal(ask.mock.callCount(), 1);
  await assert.rejects(handoff(records(), async () => 'x'.repeat(160)));
});
