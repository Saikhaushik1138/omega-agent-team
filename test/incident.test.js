import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAcademy } from '../src/academy.js';
import { createDesk } from '../src/desk.js';
import { incident } from '../src/incident.js';
import { acceptChange, diagnoseIncident } from '../src/triage.js';
import { askTirion, gateOf, proposals, revision, validatePatch, watcher } from '../src/nightwatch.js';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'apex-incident-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const patch = { workers: 4, delayMs: 0, restart: false };
const exercise = scenario => ({ scenario, seed: 6, width: 8, certified: true });
const lookup = { count: 24, p95: 100, errors: 0, incorrect: 0, offline: false };
const passed = () => ({ tests: 'PASSED', audit: 'PASSED', sonar: 'PASSED', digest: revision(), at: new Date().toISOString() });
const read = path => JSON.parse(readFileSync(path, 'utf8'));

async function context(t, dir) {
  const path = join(dir, 'results.sqlite');
  const db = openAcademy(path);
  const notify = t.mock.fn();
  const desk = createDesk(path, db, notify);
  t.after(async () => {
    await desk.stop();
    db.close();
  });
  await desk.start();
  const gate = t.mock.fn(async () => 'PASSED');
  const propose = t.mock.fn(async kind => ({ via: 'Test policy', patch: { ...patch, restart: kind === 'crash' } }));
  return { db, desk, notify, gate, propose };
}

test('triage considers availability first and requires a 20 percent latency improvement', () => {
  assert.equal(diagnoseIncident({ offline: true, dbMs: 50 }), 'crash');
  assert.equal(diagnoseIncident({ errors: 1 }), 'crash');
  assert.equal(diagnoseIncident({ dbMs: 40, depth: 2, wait: 30 }), 'database');
  assert.equal(diagnoseIncident({ dbMs: 39, depth: 2, wait: 30 }), 'queue');
  assert.equal(diagnoseIncident({ depth: 2, wait: 29 }), 'healthy');
  assert.equal(diagnoseIncident({ depth: 1, wait: 31 }), 'healthy');
  const better = { ...lookup, p95: 80 };
  assert.equal(acceptChange(lookup, better), true);
  for (const change of [{ p95: 81 }, { p95: null }, { p95: 0 }, { p95: Infinity }, { count: 23 },
    { incorrect: 1 }, { errors: 1 }, { offline: true }]) {
    assert.equal(acceptChange(lookup, { ...better, ...change }), false);
  }
  assert.equal(acceptChange({ ...lookup, count: 0 }, better), false);
  assert.equal(acceptChange({ ...lookup, p95: 0 }, better), false);
  assert.equal(acceptChange({ ...lookup, p95: null, offline: true }, better), true);
});

test('allowlist restricts capacity, delay, restart and extra fields', () => {
  assert.deepEqual(validatePatch('queue', patch), patch);
  const restart = { ...patch, restart: true };
  assert.deepEqual(validatePatch('crash', restart), restart);
  for (const change of [{ workers: 1 }, { delayMs: 85 }, { restart: true }, { extra: 1 }]) {
    assert.throws(() => validatePatch('database', { ...patch, ...change }), /Rejected/);
  }
  assert.throws(() => validatePatch('crash', patch), /Rejected/);
  assert.throws(() => validatePatch('queue', null), /Rejected/);
  assert.throws(() => validatePatch('unknown', patch), /Rejected/);
});

// Hash an isolated project tree so concurrent development cannot affect the cache test.
async function isolated(t, fn) {
  const dir = workspace(t);
  const cwd = process.cwd();
  try {
    process.chdir(dir);
    for (const root of ['test','src']) mkdirSync(root);
    for (const file of ['package.json','package-lock.json','eslint.config.js','sonar-project.properties','src/app.js']) {
      writeFileSync(file, '{}');
    }
    await fn(dir);
  } finally {
    process.chdir(cwd);
  }
}

test('proposal cache is gated, revalidated on read and scoped to source revision', t => isolated(t, async dir => {
  const request = t.mock.fn(async () => patch);
  const propose = proposals(dir, true, request);
  await assert.rejects(propose('queue', lookup, 'BLOCKED'), /blocked/);
  assert.equal((await propose('queue', lookup, 'UNVERIFIED')).via, 'Sandbox policy');
  const offline = proposals(dir, false, request);
  assert.equal((await offline('crash', lookup, 'PASSED')).patch.restart, true);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual((await propose('queue', lookup, 'PASSED')).patch, patch);
  const cached = proposals(dir, true, request);
  assert.match((await cached('queue', lookup, 'PASSED')).via, /cached/);
  assert.equal(request.mock.callCount(), 1);
  const path = join(dir, 'proposals.json');
  const entries = read(path);
  Object.values(entries)[0].workers = 9;
  writeFileSync(path, JSON.stringify(entries));
  await assert.rejects(proposals(dir, true, request)('queue', lookup, 'PASSED'), /Rejected/);
  writeFileSync('src/app.js', 'export const changed = true;');
  await cached('queue', lookup, 'PASSED');
  assert.equal(request.mock.callCount(), 2);
}));

test('stale, mismatched and incomplete checks cannot certify a trial', t => isolated(t, async dir => {
  const report = passed();
  const result = changes => gateOf({ ...report, ...changes }, report.digest);
  assert.equal(result({}), 'PASSED');
  assert.equal(result({ running: true }), 'BLOCKED');
  assert.equal(result({ at: new Date(Date.now() - 13 * 3600000).toISOString() }), 'UNVERIFIED');
  assert.equal(result({ digest: 'older' }), 'UNVERIFIED');
  assert.equal(result({ at: 'bad time' }), 'UNVERIFIED');
  assert.equal(result({ at: new Date(Date.now() + 60000).toISOString() }), 'UNVERIFIED');
  for (const key of ['audit', 'tests', 'sonar']) {
    assert.equal(result({ [key]: 'FAILED' }), 'BLOCKED');
    assert.equal(result({ [key]: 'Pending' }), 'UNVERIFIED');
  }
  assert.equal(await watcher(dir, () => {}).gate(), 'UNVERIFIED');
  writeFileSync('quality.json', JSON.stringify(report));
  const check = watcher(dir, () => {});
  const old = process.env.SONAR_TOKEN;
  try {
    process.env.SONAR_TOKEN = 'local-test-only';
    const fake = t.mock.method(globalThis, 'fetch', async url => ({
      ok: true, json: async () => url.includes('issues/search') ? { total: 7 } : { projectStatus: { status: 'OK' } },
    }));
    assert.equal(await check.gate(), 'PASSED');
    assert.equal(check.status().issues, 7);
    fake.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ projectStatus: { status: 'ERROR' } }) }));
    assert.equal(await check.gate(), 'BLOCKED');
    fake.mock.mockImplementation(async () => ({ ok: false }));
    assert.equal(await check.gate(), 'BLOCKED');
    writeFileSync('src/app.js', 'export const next = true;');
    assert.equal(await check.gate(), 'UNVERIFIED');
  } finally {
    if (old === undefined) delete process.env.SONAR_TOKEN;
    else process.env.SONAR_TOKEN = old;
  }
}));

test('a killed supervisor resumes at verifier with no duplicate decision or patch', async t => {
  const dir = workspace(t);
  const script = `
    import { openAcademy } from '${new URL('../src/academy.js', import.meta.url)}';
    import { createDesk } from '${new URL('../src/desk.js', import.meta.url)}';
    import { incident } from '${new URL('../src/incident.js', import.meta.url)}';
    const db = openAcademy('results.sqlite');
    const notify = () => {};
    const desk = createDesk('results.sqlite', db, notify);
    await desk.start();
    const gate = async () => 'PASSED';
    const propose = async () => ({ via: 'Test', patch: { workers: 4, delayMs: 0, restart: false } });
    function onCheckpoint(cp) {
      if (cp.nextNodeIds.includes('verifier')) process.kill(process.pid, 'SIGKILL');
    }
    await incident({ db, desk, notify, gate, propose, onCheckpoint }, '.', ${JSON.stringify(exercise('surge'))});
    await desk.stop();
    db.close();
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, timeout: 20000 });
  assert.equal(child.signal, 'SIGKILL', child.stderr.toString());
  const saved = read(join(dir, 'incident.json'));
  assert.deepEqual(saved.checkpoint.nextNodeIds, ['verifier']);
  const ctx = await context(t, dir);
  const result = await incident(ctx, dir, exercise('slow'));
  assert.equal(result.at, saved.run.at);
  assert.equal(result.scenario, 'surge');
  assert.equal(result.kind, 'queue');
  assert.equal(result.verdict, 'keep');
  assert.equal(result.after.incorrect + result.after.errors, 0);
  assert.equal(ctx.propose.mock.callCount(), 0);
  const requests = ctx.desk.stats().requests;
  assert.deepEqual(await incident(ctx, dir, exercise('slow')), result);
  assert.equal(ctx.desk.stats().requests, requests);
  const log = readdirSync(dir).find(f => f.endsWith('.jsonl'));
  const entries = readFileSync(join(dir, log), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  for (const kind of ['candidate.applied', 'resumed', 'completed']) {
    assert.equal(entries.filter(event => event.kind === kind).length, 1, kind);
  }
});

test('gate checks prevent uncertified changes and restore the worker even on failure', async t => {
  const dir = workspace(t);
  const ctx = await context(t, dir);
  await assert.rejects(incident(ctx, dir, exercise('missing')), /Unknown exercise/);
  await assert.rejects(incident(ctx, dir, { ...exercise('crash'), width: 1 }), /Unknown exercise/);
  for (const status of ['BLOCKED', 'UNVERIFIED']) {
    const blocked = { ...ctx, gate: async () => status };
    await assert.rejects(incident(blocked, join(dir, status), exercise('crash')), /nightwatch|blocked/i);
    assert.ok(ctx.desk.stats().online);
    assert.equal(ctx.propose.mock.callCount(), 0);
  }
  const changes = ['PASSED', 'UNVERIFIED'];
  const changing = { ...ctx, gate: async () => changes.shift() };
  await assert.rejects(incident(changing, join(dir, 'changed'), { ...exercise('crash'), certified: false }), /recovery|changed/i);
  assert.ok(ctx.desk.stats().online);
});

for (const [scenario, kind, verdict] of [
  ['slow', 'database', 'keep'], ['crash', 'crash', 'restored'], ['rollback', 'queue', 'rollback'],
]) {
  test('real incident ' + scenario + ' returns ' + verdict + ' and leaves a healthy desk', async t => {
    const dir = workspace(t);
    const ctx = await context(t, dir);
    const result = await incident(ctx, dir, exercise(scenario));
    assert.equal(result.kind, kind);
    assert.equal(result.verdict, verdict);
    assert.equal(result.after.incorrect + result.after.errors, 0);
    assert.equal(ctx.propose.mock.callCount(), 1);
    assert.equal(ctx.gate.mock.callCount(), 2);
    assert.ok(ctx.desk.stats().online);
    assert.equal(ctx.desk.stats().workers, 4);
    if (scenario === 'crash') assert.equal(result.before.errors, 24);
    if (scenario === 'slow') assert.ok(result.after.dbMs < result.before.dbMs);
    if (scenario === 'rollback') assert.equal(result.restored.incorrect + result.restored.errors, 0);
  });
}

// The test process sees ONLY the scratch directory on PATH. No real npm, scanner,
// network request or coding model can run through this adapter.
test('NightWatch serializes checks and fails closed on local check failures', t => isolated(t, async dir => {
  if (process.platform === 'win32') return t.skip('POSIX executables required');
  const executable = (name, body) => writeFileSync(name, '#!' + process.execPath + '\n' + body, { mode: 0o700 });
  mkdirSync('node_modules/.bin', { recursive: true });
  executable('npm', `
    if (process.argv[2] === 'run' && require('node:fs').existsSync('fail-test')) process.exit(1);
    console.log(process.argv.slice(2).join(' '));
  `);
  executable('node_modules/.bin/sonar-scanner-npm', `
    if (!process.env.SONAR_TOKEN || require('node:fs').existsSync('fail-scan')) process.exit(1);
    console.log('scan complete');
  `);
  executable('tirion', `
    if (process.argv[3] !== 'fail-on-ask' || !process.argv.at(-1).includes('queue')) process.exit(1);
    console.log(JSON.stringify({ workers: 4, delayMs: 0, restart: false }));
  `);
  const { PATH, SONAR_TOKEN } = process.env;
  try {
    process.env.PATH = dir;
    process.env.SONAR_TOKEN = 'local-test-only';
    const api = t.mock.method(globalThis, 'fetch', async () => ({
      ok: true, json: async () => ({ projectStatus: { status: 'OK' }, total: 0 }),
    }));
    const control = watcher(dir, t.mock.fn());
    const running = control.run();
    await assert.rejects(control.run(), /already in progress/);
    assert.equal(await control.gate(), 'BLOCKED');
    await running;
    assert.equal(await control.gate(), 'PASSED');
    assert.equal(read('quality.json').issues, 0);
    assert.match(readFileSync('quality.log', 'utf8'), /run check\naudit --audit-level=high\nscan complete/);
    assert.deepEqual(await askTirion('queue', lookup, 'PASSED'), patch);
    api.mock.mockImplementation(async () => ({ ok: false }));
    await control.run();
    assert.equal(control.status().sonar, 'FAILED');
    const calls = api.mock.callCount();
    writeFileSync('fail-scan', '');
    await control.run();
    assert.equal(api.mock.callCount(), calls);
    assert.equal(control.status().sonar, 'FAILED');
    writeFileSync('fail-test', '');
    await control.run();
    assert.equal(control.status().tests, 'FAILED');
    assert.equal(control.status().sonar, 'Pending');
    assert.equal(await control.gate(), 'BLOCKED');
  } finally {
    process.env.PATH = PATH;
    if (SONAR_TOKEN === undefined) delete process.env.SONAR_TOKEN;
    else process.env.SONAR_TOKEN = SONAR_TOKEN;
  }
}));
