import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FileMemoryStore } from '@future-agi/omega-memory';
import { runDaily } from '../src/run.js';
import { readProgress, runFiles } from '../src/store.js';
import { createTeam } from '../src/team.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'omega-notes-'));
  t.after(() => rmSync(root, { recursive: true }));
  const notesFile = join(root, 'notes.md');
  writeFileSync(notesFile, 'TODO: Submit receipts today\n- [x] Pack bag\n- [ ] Mail card');
  return { dir: join(root, 'runs'), notesFile };
}

const read = path => readFileSync(path, 'utf8');
const events = path => read(path).trim().split('\n').map(line => JSON.parse(line));
const stepIds = (log, kind) => events(log).filter(e => e.kind === kind).map(e => e.nodeId);
const steps = ['input', 'extract', 'plan', 'final'];

test('both agents run and store their replies; the log has timestamps but no note content', async t => {
  const options = fixture(t);
  const { report, log } = await runDaily(options);
  assert.match(read(report), /Submit receipts today[\s\S]*Mail card/u);
  assert.doesNotMatch(read(report), /Pack bag/u);
  assert.doesNotMatch(read(log), /receipts|Mail card/u);
  assert.deepEqual(stepIds(log, 'workflow.step.started'), steps);
  assert.deepEqual(stepIds(log, 'workflow.step.finished'), steps);
  for (const { timestamp } of events(log)) assert.equal(new Date(timestamp).toISOString(), timestamp);
  const saved = readProgress(options.dir);
  assert.equal(saved.checkpoint.phase, 'finished');
  assert.ok(saved.completedAt);
  const store = new FileMemoryStore(runFiles(options.dir, saved.startedAt).memory);
  const replies = await store.list('session');
  assert.equal(replies.length, 2);
});

function interruptPlanner(cwd, ...args) {
  const worker = fileURLToPath(new URL('./stop-at-plan.js', import.meta.url));
  return spawnSync(process.execPath, [worker, '--interrupt', ...args], {
    cwd, encoding: 'utf8', timeout: 15000,
  });
}

test('interrupt helper rejects relative and absolute output paths without creating them', t => {
  const { dir, notesFile } = fixture(t);
  const cwd = mkdtempSync(join(dirname(dir), 'child-'));
  for (const output of ['../runs', dir]) {
    const child = interruptPlanner(cwd, output, notesFile);
    assert.equal(existsSync(dir), false, `Created output for ${output}`);
    assert.equal(child.status, 1, child.stderr);
    assert.match(child.stderr, /Usage/u);
  }
});

test('SIGKILL in the planner: restart with no notes file uses the saved extractor result once', async t => {
  const options = fixture(t);
  const child = interruptPlanner(dirname(options.notesFile));
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  const saved = readProgress(options.dir);
  assert.deepEqual(saved.checkpoint.completedNodeIds, ['input', 'extract']);
  assert.deepEqual(saved.checkpoint.nextNodeIds, ['plan']);
  assert.equal(saved.completedAt, undefined);
  rmSync(options.notesFile);
  await assert.rejects(runDaily({ ...options, fresh: true }), /unfinished/u);
  const result = await runDaily(options);
  assert.equal(result.status, 'resumed');
  assert.match(read(result.report), /Submit receipts today/u);
  assert.deepEqual(stepIds(result.log, 'workflow.step.started'), ['input', 'extract', 'plan', 'plan', 'final']);
  assert.deepEqual(stepIds(result.log, 'workflow.step.finished'), steps);
});

test('a failed planner is retried without running the extractor again or changing providers', async t => {
  const options = fixture(t);
  const team = createTeam();
  team.providers.get('local-planner').generate = async () => { throw new Error('transient failure'); };
  await assert.rejects(runDaily({ ...options, team }), /failed at plan/u);
  assert.equal(readProgress(options.dir).checkpoint.phase, 'failed');
  const changed = createTeam({ PLANNER_MODEL: 'gemini:gemini-4-pro', GEMINI_API_KEY: 'unused' });
  await assert.rejects(runDaily({ ...options, team: changed }), /original model settings/u);
  const { log } = await runDaily(options);
  assert.deepEqual(stepIds(log, 'workflow.step.failed'), ['plan']);
  assert.deepEqual(stepIds(log, 'workflow.step.finished'), steps);
  assert.doesNotMatch(read(log), /transient failure/u);
});

test('overlapping ticks share one run, and a new UTC day or --new starts fresh', async t => {
  const options = { ...fixture(t), now: new Date('2026-09-23T02:00:00Z') };
  const runs = await Promise.all([runDaily(options), runDaily(options)]);
  assert.deepEqual(runs.map(r => r.status).sort(), ['already completed', 'completed']);
  assert.equal(runs[0].report, runs[1].report);
  assert.deepEqual(stepIds(runs[0].log, 'workflow.step.started'), steps);
  const again = await runDaily({ ...options, now: new Date('2026-09-23T04:00:00Z'), fresh: true });
  assert.notEqual(again.report, runs[0].report);
  const tomorrow = await runDaily({ ...options, now: new Date('2026-09-24T02:00:00Z') });
  assert.match(read(tomorrow.report), /2026-09-24/u);
});

test('re-publish a missing report from the final snapshot without another agent call', async t => {
  const options = fixture(t);
  const first = await runDaily(options);
  const markdown = read(first.report);
  rmSync(first.report);
  const second = await runDaily(options);
  assert.equal(read(second.report), markdown);
  assert.deepEqual(stepIds(first.log, 'workflow.step.started'), steps);
});

test('optional Gemini providers use separate model IDs and reject bad handoffs before checkpointing', async t => {
  const requests = [];
  const replies = ['{}', '["Mail card"]', 'no checklist', '- [ ] Mail card'];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const message = { role: 'assistant', content: replies.shift() };
    return Response.json({ choices: [{ message, finish_reason: 'stop' }] });
  });
  const team = createTeam({
    EXTRACTOR_MODEL: 'gemini:gemini-3.5-flash', PLANNER_MODEL: 'gemini:gemini-4-pro',
    GEMINI_API_KEY: 'offline-test',
  });
  const options = { ...fixture(t), team };
  await assert.rejects(runDaily(options), /failed at extract/u);
  await assert.rejects(runDaily(options), /failed at plan/u);
  const { report, log } = await runDaily(options);
  assert.match(read(report), /Mail card/u);
  assert.deepEqual(requests.map(r => r.model), ['gemini-3.5-flash', 'gemini-3.5-flash', 'gemini-4-pro', 'gemini-4-pro']);
  assert.equal(requests.at(-1).messages.at(-1).content, '["Mail card"]');
  assert.doesNotMatch(read(log), /offline-test/u);
});

test('corrupt progress fails closed without overwriting the saved data', async t => {
  const { dir, notesFile } = fixture(t);
  await runDaily({ dir, notesFile });
  const path = join(dir, 'checkpoint.json');
  for (const invalid of ['not JSON', '{}', '{"startedAt":"../bad"}']) {
    writeFileSync(path, invalid);
    await assert.rejects(runDaily({ dir, notesFile }), /Cannot read checkpoint/u);
    assert.equal(read(path), invalid);
  }
});
