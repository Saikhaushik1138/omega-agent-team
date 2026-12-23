// Executable companion to the evidence guide. Reads only the bundled records.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openAcademy } from '../src/academy.js';
import { makeBatch, probe } from '../src/desk.js';
import { diagnose, forecast } from '../src/diagnosis.js';
import { validateTrial } from '../src/journal.js';
import { revision, validatePatch } from '../src/nightwatch.js';
import { decide } from '../src/rehearsal.js';
import { acceptChange, diagnoseIncident } from '../src/triage.js';
import { handoff, validate } from '../demo/handoff.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const records = path => read(path).trim().split(/\r?\n/).map(line => JSON.parse(line));
const timing = JSON.parse(read('evidence/timing.json'));

function checkBuild() {
  const scan = JSON.parse(read('evidence/worker-scan.json'));
  assert.equal(scan.qualityGate, 'OK');
  assert.equal(scan.ignoredConditions, false);
  assert.ok(scan.conditions.length && scan.conditions.every(condition => condition.status === 'OK'));
  const match = revision() === scan.sourceDigest;
  console.log('Local scan · %s · %s lines · %d open issues · %s', scan.completed, scan.measures.ncloc,
    scan.openIssues, match ? 'source digest matches' : 'historical result for a different build');
}

function checkTimeline(rows, clock) {
  assert.equal(clock.status, 'complete');
  assert.ok(clock.activeMs >= 21_600_000);
  assert.equal(rows.at(-1).elapsedMs, clock.activeMs);
  const start = Date.parse(clock.startedAt);
  const end = Date.parse(clock.updatedAt);
  assert.ok(end - start >= clock.activeMs);
  let previousEnd = start;
  let elapsed = 0;
  for (const [index, row] of rows.entries()) {
    const began = Date.parse(row.startedAt ?? row.at);
    const finished = Date.parse(row.endedAt);
    assert.equal(row.cycle, index + 1);
    assert.ok(previousEnd <= began && began <= finished && finished <= end);
    assert.ok(row.elapsedMs >= elapsed && row.elapsedMs <= began - start + 1000);
    previousEnd = finished;
    elapsed = row.elapsedMs;
  }
}

function checkFirstTrial(row) {
  const [observation, selection, verification] = records('evidence/first-trial.jsonl');
  assert.equal(observation.kind, 'observed');
  assert.equal(selection.kind, 'capacity.selected');
  assert.equal(verification.kind, 'verified');
  for (const batch of ['normal', 'before']) assert.deepEqual(observation[batch], { ...row[batch], errorRate: 0 });
  assert.equal(selection.candidate, row.candidate);
  assert.deepEqual(verification.after, { ...row.after, errorRate: 0 });
  assert.equal(verification.verdict, row.verdict);
}

function checkBaseline() {
  const rows = records('../runs/reviewed/baseline.jsonl');
  checkTimeline(rows, timing.baseline);
  checkFirstTrial(rows[0]);
  assert.equal(timing.baseline.resumes, 0);
  assert.equal(timing.baseline.gaps, 0);
  let maxWait = 0;
  let responses = 0;
  const flagged = [];
  for (const [index, row] of rows.entries()) {
    if (index > 0) maxWait = Math.max(maxWait, Date.parse(row.startedAt) - Date.parse(rows[index - 1].endedAt));
    assert.deepEqual(row.steps.map(s => s.step), ['input', 'observer', 'recovery', 'verifier', 'final']);
    const times = [row.startedAt, ...row.steps.map(s => s.at), row.endedAt].map(value => Date.parse(value));
    assert.ok(times.every((time, i) => i === 0 || time >= times[i - 1]));
    for (const batch of [row.normal, row.before, row.after]) {
      assert.deepEqual([batch.count, batch.errors, batch.incorrect], [24, 0, 0]);
      responses += batch.count;
    }
    const congested = row.before.depth >= 3 && row.before.wait > 60 && row.before.p95 > row.normal.p95;
    assert.equal(row.candidate, congested ? 4 : 1);
    assert.equal(row.verdict, row.candidate === 4 ? decide(row.before, row.after) : 'unchanged');
    assert.equal(row.workers, row.verdict === 'keep' ? 4 : 1);
    const model = forecast(rows.slice(0, index), row.width);
    assert.deepEqual(row.model, model);
    assert.equal(row.diagnosis, diagnose(row, model));
    if (row.diagnosis === 'unexpected slowdown') flagged.push(row.cycle);
  }
  assert.ok(maxWait <= 61_000, 'Unexpected break in the recorded one-minute schedule');
  console.log('Continuous run · %d trials · %d s monitored · longest wait %d ms',
    rows.length, timing.baseline.activeMs / 1000, maxWait);
  const kept = rows.filter(row => row.verdict === 'keep').length;
  const unchanged = rows.filter(row => row.verdict === 'unchanged').length;
  console.log('Baseline · %d matches · %d increases · %d unchanged · flagged %s', responses, kept, unchanged, flagged.join(', '));
}

function checkSettings(row) {
  assert.deepEqual(validatePatch(row.kind, row.patch), row.patch);
  const expected = row.scenario === 'rollback' ? { workers: 1, delayMs: 85 } : row.patch;
  assert.deepEqual(row.settings, expected);
}

function checkOperator() {
  const rows = records('evidence/operator.jsonl');
  checkTimeline(rows, timing.operator);
  let correct = 0;
  const counts = { keep: 0, restored: 0, rollback: 0 };
  const unexpected = [];
  for (const row of rows) {
    validateTrial(row);
    assert.equal(row.certified, true);
    assert.match(row.proposal, /^Tirion cached · /u);
    assert.equal(diagnoseIncident(row.before), row.kind);
    checkSettings(row);
    const accepted = acceptChange(row.before, row.after);
    const success = row.before.offline ? 'restored' : 'keep';
    assert.equal(row.verdict, accepted ? success : 'rollback', 'Drill ' + row.cycle);
    assert.equal(Boolean(row.restored), !accepted);
    if (!accepted && row.scenario !== 'rollback') unexpected.push(row.cycle);
    counts[row.verdict]++;
    correct += row.after.count - row.after.errors - row.after.incorrect;
  }
  console.log('Expanded run · %d drills · %d correct candidate lookups', rows.length, correct);
  console.log('Decisions', counts, 'Unexpected rollback at', unexpected);
}

function checkRestart() {
  const events = records('evidence/restart.jsonl');
  const result = JSON.parse(read('evidence/restart-result.json'));
  validateTrial(result);
  checkSettings(result);
  const markers = events.filter(e => ['started', 'candidate.applied', 'proof.interrupt', 'resumed', 'completed'].includes(e.kind));
  assert.deepEqual(markers.map(e => e.kind), ['started', 'candidate.applied', 'proof.interrupt', 'resumed', 'completed']);
  assert.equal(markers[0].at, markers[3].at);
  assert.equal(result.at, markers[0].at);
  assert.deepEqual(markers[1].settings, result.settings);
  const cut = events.indexOf(markers[2]);
  assert.equal(events[cut - 1].kind, 'checkpoint');
  assert.deepEqual(events[cut - 1].next, ['verifier']);
  assert.equal(events[cut + 1].kind, 'resumed');
  const steps = list => list.filter(e => e.kind === 'workflow.step.finished').map(e => e.nodeId);
  assert.deepEqual(steps(events.slice(0, cut)), ['input', 'observer', 'diagnostician', 'nightwatch', 'engineer', 'recovery']);
  assert.deepEqual(steps(events.slice(cut)), ['verifier', 'final']);
  assert.equal(markers.at(-1).verdict, 'keep');
  assert.equal(result.verdict, 'keep');
  assert.equal(acceptChange(result.before, result.after), true);
  console.log('Restart · %s · one application · resumed at verifier', markers[0].at);
}

// Run the actual Omega handoff with a recorded model response. Never invoke the CLI.
async function replayHandoff() {
  const rows = records('evidence/handoff-drills.jsonl');
  rows.forEach(checkSettings);
  const saved = JSON.parse(read('evidence/handoff.json'));
  let requests = 0;
  const replay = async metrics => {
    requests++;
    assert.deepEqual(metrics, saved.metrics);
    return saved.advice;
  };
  assert.deepEqual(await handoff(rows, replay), saved);
  assert.equal(requests, 1);
  const blocked = structuredClone(rows);
  blocked[0].gate = 'BLOCKED';
  await assert.rejects(handoff(blocked, replay), /Handoff workflow failed/);
  assert.equal(requests, 1);
  console.log('Omega handoff · recorded Tirion response reproduced · blocked gate made zero requests');
}

// A separate what-if exercise. Hold the recorded speed constant and vary only one mark.
async function changeOneMark(surge) {
  const db = openAcademy();
  try {
    const batch = makeBatch(db, surge.seed);
    const desk = {
      stats: () => ({ online: true }),
      query(id, dob) {
        const student = db.lookup(id, dob);
        if (id === batch[0].id) student.subjects[0].marks--;
        return { student, ms: surge.after.p95, wait: 0, depth: 0, dbMs: 0 };
      },
    };
    const altered = await probe(desk, batch, surge.width);
    assert.equal(acceptChange(surge.before, surge.after), true);
    assert.deepEqual([altered.count, altered.errors, altered.incorrect, altered.p95], [24, 0, 1, surge.after.p95]);
    assert.equal(acceptChange(surge.before, altered), false);
    const { name, total, subjects } = batch[0].expected;
    console.log('What-if · %s · %s mark %d → %d · total still %d · %d ms p95 · rejected',
      name, subjects[0].code, subjects[0].marks, subjects[0].marks - 1, total, altered.p95);
  } finally {
    db.close();
  }
}

checkBuild();
checkBaseline();
checkOperator();
checkRestart();
const drills = records('../runs/reviewed/drills.jsonl');
drills.forEach(checkSettings);
const sources = validate(drills).map(row => row.source);
assert.deepEqual(sources, ['fresh', 'fresh', 'fresh', 'cached']);
console.log('Live drill proposal sources ·', sources.join(', '));
await replayHandoff();
await changeOneMark(drills.find(row => row.scenario === 'surge'));
