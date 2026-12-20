import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ids, resultFor } from '../src/fixture.js';
import { decide, summarize } from '../src/rehearsal.js';
import { rehearse } from '../src/apex.js';

test('only the 24 synthetic IDs are served', () => {
  assert.equal(new Set(ids).size, 24);
  for (const id of ids) assert.equal(resultFor(id).id, id);
  assert.equal(resultFor('A1025'), null);
  assert.equal(resultFor('A1001').score, 87);
});

test('a faster but incomplete or incorrect replay fails closed', () => {
  const before = { count: 24, p95: 200 };
  const after = { count: 24, p95: 90, errors: 0, incorrect: 0 };
  for (const change of [{ p95: 200 }, { count: 23 }, { errors: 1 }, { incorrect: 1 }, { p95: null }]) {
    assert.equal(decide(before, { ...after, ...change }), 'rollback');
  }
  assert.equal(decide(before, after), 'keep');
  assert.equal(summarize([{ status: 'rejected' }], 50).errorRate, 1);
});

test('a new process resumes verification without duplicating capacity selection', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'apex-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../src/apex-cli.js', import.meta.url));
  const child = spawnSync(process.execPath, [script, '--interrupt'], { cwd, timeout: 30000 });
  assert.equal(child.status, 75, child.stderr.toString());
  const dir = join(cwd, 'runs/apex');
  const saved = JSON.parse(readFileSync(join(dir, 'state.json')));
  assert.deepEqual(saved.checkpoint.nextNodeIds, ['verifier']);
  const result = await rehearse(dir);
  assert.equal(result.startedAt, saved.startedAt);
  assert.equal(result.after.incorrect + result.after.errors, 0);
  assert.equal(result.after.count, 24);
  assert.equal(result.candidate, 4);
  const log = readdirSync(dir).find(name => name.endsWith('.jsonl'));
  const events = readFileSync(join(dir, log), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  for (const kind of ['observed','capacity.selected','resumed','verified','completed']) {
    assert.equal(events.filter(event => event.kind === kind).length, 1, kind);
  }
});
