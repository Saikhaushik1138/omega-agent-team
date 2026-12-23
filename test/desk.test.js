import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAcademy, samples } from '../src/academy.js';
import { createDesk, faults, healthy, makeBatch, probe } from '../src/desk.js';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'apex-desk-'));
  const path = join(dir, 'desk.sqlite');
  const db = openAcademy(path);
  const events = [];
  const desk = createDesk(path, db, (...event) => events.push(event));
  t.after(async () => {
    await desk.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await Promise.all([desk.start(), desk.start()]);
  const batch = makeBatch(db, 11);
  assert.equal(new Set(batch.map(x => x.id)).size, 24);
  return { db, desk, batch, events };
}

test('the worker rejects direct starts, arguments and unknown database IDs before opening SQLite', async t => {
  const worker = new URL('../src/desk-worker.js', import.meta.url);
  const cwd = mkdtempSync(join(tmpdir(), 'apex-worker-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const direct = childProcess.spawnSync(process.execPath, [fileURLToPath(worker)], {
    cwd, env: { APEX_DESK_DATABASE: 'studio' }, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(direct.status, 1);
  assert.match(direct.stderr, /supervisor/);
  for (const [args, database] of [[['extra.sqlite'], 'studio'], [[], 'unknown.sqlite'], [[], 'constructor']]) {
    const child = childProcess.fork(worker, args, {
      cwd, env: { APEX_DESK_DATABASE: database }, execArgv: [], silent: true, timeout: 5000,
    });
    const [code] = await once(child, 'exit');
    assert.equal(code, 1);
  }
  assert.throws(() => createDesk(join(cwd, 'unlisted.sqlite')), /Unknown results database/);
  assert.deepEqual(readdirSync(cwd), []);
});

test('a surge queues work and the replay serves the same 24 correct transcripts', async t => {
  const { desk, batch } = await fixture(t);
  assert.throws(() => desk.configure({ ...healthy, workers: 30 }), /Unsafe/);
  assert.throws(() => desk.configure({ ...healthy, delayMs: -1 }), /Unsafe/);
  desk.configure(faults.surge);
  const before = await probe(desk, batch, 8);
  assert.equal(before.depth, 7);
  assert.ok(before.wait > 60);
  assert.equal(before.errors + before.incorrect, 0);
  desk.configure(healthy);
  const after = await probe(desk, batch, 8);
  assert.equal(after.count, 24);
  assert.equal(after.errors + after.incorrect, 0);
  assert.equal(after.depth, 4);
  assert.ok(after.p95 < before.p95);
  const snapshot = desk.stats();
  assert.equal(snapshot.requests, 48);
  assert.equal(snapshot.students, 10000);
  assert.ok(snapshot.dbOk && snapshot.online && snapshot.rps > 0);
});

test('injected database delay is visible independently of worker queueing', async t => {
  const { desk, batch } = await fixture(t);
  desk.configure(faults.slow);
  const delayed = await probe(desk, batch, 4);
  assert.equal(delayed.depth, 0);
  assert.ok(delayed.dbMs >= 75);
  desk.configure(healthy);
  const replay = await probe(desk, batch, 4);
  assert.ok(replay.dbMs < delayed.dbMs);
  assert.equal(replay.incorrect + replay.errors, 0);
});

test('SQLite worker respects credentials, distinguishes wrong results, and honors withdrawal', async t => {
  const { db, desk, batch } = await fixture(t);
  const [first, second] = samples;
  assert.equal((await desk.query(first.id, second.dob)).student, null);
  assert.equal((await desk.query(first.id, first.dob)).student.name, 'Mira Rao');
  const mismatched = [{ ...batch[0], expected: batch[1].expected }];
  const result = await probe(desk, mismatched, 1);
  assert.equal(result.incorrect, 1);
  assert.equal(result.errors, 0);
  db.publish(null);
  assert.throws(() => makeBatch(db, 11), /Release is not available/);
  assert.equal((await desk.query(first.id, first.dob)).student, null);
  db.publish(new Date().toISOString());
  assert.deepEqual((await desk.query(first.id, first.dob)).student, db.lookup(first.id, first.dob));
});

test('offline probe records 24 errors and service restart keeps the database', async t => {
  const { desk, batch, events } = await fixture(t);
  await desk.stop();
  const offline = await probe(desk, batch, 8);
  assert.equal(offline.offline, true);
  assert.equal(offline.errors, 24);
  assert.equal(offline.p95, null);
  assert.equal(offline.dbMs, 0);
  desk.configure(faults.crash);
  await desk.start();
  const replay = await probe(desk, batch, 8);
  assert.equal(replay.offline, false);
  assert.equal(replay.errors + replay.incorrect, 0);
  assert.equal(desk.stats().restarts, 1);
  assert.deepEqual(events, []);
});

test('unexpected worker death releases queued requests and triggers an owned restart', async t => {
  // Capture only the fork made by this fixture. No PID discovery or external process control.
  const fork = childProcess.fork;
  const workers = [];
  const capture = t.mock.method(childProcess, 'fork', (...args) => {
    const child = fork(...args);
    workers.push(child);
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    capture.mock.restore();
    syncBuiltinESMExports();
  });
  const { desk, batch, events } = await fixture(t);
  desk.configure(faults.slow);
  const pending = batch.map(({ id, dob }) => desk.query(id, dob));
  assert.equal(desk.stats().queued, 20);
  assert.equal(workers.length, 1);
  const exited = once(workers[0], 'exit', { signal: AbortSignal.timeout(5000) });
  workers[0].kill('SIGKILL');
  await exited;
  assert.equal(workers.length, 2);
  assert.ok((await Promise.all(pending)).every(r => !r.student));
  assert.ok(events.some(([level, agent]) => level === 'warn' && agent === 'DevResurrect'));
  await desk.start();
  desk.configure(healthy);
  const replay = await probe(desk, batch, 8);
  assert.equal(replay.errors + replay.incorrect, 0);
  assert.equal(desk.stats().restarts, 1);
});
