import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { diagnose, forecast } from './diagnosis.js';
import { decide } from './rehearsal.js';

const sixHours = 21600000;
function requireTrue(value, label) {
  if (!value) throw new Error('Invalid shift evidence: ' + label);
}

function timestamp(value) {
  requireTrue(typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value, 'timestamp');
  return Date.parse(value);
}

function checkMetrics(m) {
  requireTrue(m.count === 24 && m.errors === 0 && m.incorrect === 0 && m.errorRate === 0, 'result integrity');
  const { p95, throughput, wait, depth } = m;
  requireTrue([p95, throughput, wait, depth].every(v => Number.isSafeInteger(v) && v >= 0), 'metrics');
  return { count: 24, errors: 0, incorrect: 0, p95, throughput, wait, depth };
}

function checkEvents(t, events) {
  const finished = events.filter(e => e.kind === 'workflow.step.finished');
  const steps = finished.map(e => e.nodeId);
  requireTrue(isDeepStrictEqual(steps, ['input','observer','recovery','verifier','final']), 'Omega steps');
  const observed = events.find(e => e.kind === 'observed');
  const verified = events.find(e => e.kind === 'verified');
  requireTrue(isDeepStrictEqual(observed?.normal, t.normal) && isDeepStrictEqual(observed?.before, t.before) &&
    isDeepStrictEqual(verified?.after, t.after), 'event metrics');
  requireTrue(events.filter(e => e.kind === 'capacity.selected').length === 1 &&
    events.find(e => e.kind === 'capacity.selected').candidate === t.candidate, 'capacity selection');
  requireTrue(verified.verdict === t.verdict && verified.workers === t.workers &&
    events.some(e => e.kind === 'workflow.finished'), 'verification');
  return finished.map(e => {
    requireTrue(timestamp(e.timestamp) >= Date.parse(t.startedAt) && Date.parse(e.timestamp) <= Date.parse(t.endedAt), 'step time');
    return { step: e.nodeId, at: e.timestamp };
  });
}

function trial(t, i, history, events) {
  const { cycle, width, startedAt, endedAt, elapsedMs, candidate, workers, verdict } = t;
  requireTrue(cycle === i + 1 && width === [8,2,12,4,6][i % 5], 'sequence');
  requireTrue(timestamp(endedAt) >= timestamp(startedAt), 'trial time');
  requireTrue(Number.isSafeInteger(elapsedMs) && elapsedMs >= 0, 'elapsed time');
  const normal = checkMetrics(t.normal), before = checkMetrics(t.before), after = checkMetrics(t.after);
  const congested = before.depth >= 3 && before.wait > 60 && before.p95 > normal.p95;
  requireTrue(candidate === (congested ? 4 : 1) && t.original === 1, 'capacity');
  requireTrue(verdict === (congested ? decide(before, after) : 'unchanged') &&
    workers === (verdict === 'keep' ? 4 : 1), 'decision');
  const model = forecast(history, width);
  const diagnosis = diagnose(t, model);
  requireTrue(isDeepStrictEqual(t.model, model) && t.diagnosis === diagnosis, 'diagnosis');
  return { cycle, startedAt, endedAt, elapsedMs, width, normal, before, after, candidate,
    workers, verdict, model, diagnosis, steps: checkEvents(t, events) };
}

export function validateShift(state, load) {
  const start = timestamp(state.startedAt);
  const end = timestamp(state.updatedAt);
  requireTrue(state.goal === sixHours && Number.isSafeInteger(state.activeMs) &&
    state.activeMs >= 0 && state.activeMs <= end - start + 1000, 'monitored duration');
  const rows = [];
  for (const [i, t] of state.trials.entries()) {
    const last = rows.at(-1);
    const row = trial(t, i, rows, load(i + 1, t.startedAt));
    requireTrue(timestamp(row.startedAt) >= (last ? timestamp(last.endedAt) : start) &&
      timestamp(row.endedAt) <= end && row.elapsedMs <= state.activeMs &&
      row.elapsedMs <= timestamp(row.startedAt) - start + 1000, 'timeline');
    const gap = row.elapsedMs - (last?.elapsedMs ?? 0);
    requireTrue(gap <= 100000 && (!last || gap >= 60000 || row.elapsedMs >= sixHours), 'trial cadence');
    rows.push(row);
  }
  const complete = state.status === 'complete';
  if (complete) requireTrue(rows.length >= 2 && rows.at(-1).elapsedMs >= sixHours &&
    timestamp(rows.at(-1).endedAt) - start >= sixHours, 'six-hour threshold');
  return { complete, rows };
}

export function audit(dir) {
  const state = JSON.parse(readFileSync(join(dir, 'campaign.json'), 'utf8'));
  const result = validateShift(state, (cycle, startedAt) => {
    timestamp(startedAt);
    const path = join(dir, 'trial-' + cycle, startedAt.replaceAll(':', '-') + '.jsonl');
    return readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  });
  return { ...result, activeMs: state.activeMs, status: state.status };
}
