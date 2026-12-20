import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('CLI reads .env from the working directory, creates runs/, and rejects unknown flags', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'daily-actions-'));
  t.after(() => rmSync(cwd, { recursive: true }));
  writeFileSync(join(cwd, '.env'), 'NOTES_FILE=personal.md\n');
  writeFileSync(join(cwd, 'personal.md'), 'TODO: Schedule a checkup');
  const run = (...args) => spawnSync(process.execPath, ['--env-file-if-exists=.env', cli, ...args], {
    cwd, encoding: 'utf8', timeout: 15000,
    env: { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE },
  });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const dir = join(cwd, 'runs');
  const report = readdirSync(dir).find(file => file.endsWith('.md'));
  assert.match(readFileSync(join(dir, report), 'utf8'), /- \[ \] Schedule a checkup/u);
  const bad = run('--oops');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Usage/u);
});
