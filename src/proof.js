import { withFileLock } from '@future-agi/omega-core';
import { existsSync, mkdirSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { openAcademy } from './academy.js';
import { createDesk } from './desk.js';
import { incident } from './incident.js';
import { watcher, proposals } from './nightwatch.js';
import { runFiles } from './store.js';

const root = 'runs/proof';
const current = join(root, 'current');
const statePath = join(current, 'incident.json');
const usage = 'Usage: node src/proof.js interrupt [--live]  |  node src/proof.js resume [--live]';
const colors = { info: 36, ok: 32, warn: 33, error: 31 };
function notify(level, agent, message) {
  const label = agent.padEnd(16);
  const color = process.stdout.isTTY && !('NO_COLOR' in process.env);
  const title = color ? '\x1b[1;' + colors[level] + 'm' + label + '\x1b[0m' : label;
  // Finish writing the checkpoint announcement before the deliberate SIGKILL.
  writeSync(1, '  ' + title + '  ' + message + '\n');
}

function savedRun() {
  if (!existsSync(statePath)) return null;
  const saved = JSON.parse(readFileSync(statePath, 'utf8'));
  if (new Date(saved.run.at).toISOString() !== saved.run.at) throw new Error('Invalid run timestamp');
  return saved;
}

function prepare(command) {
  const prior = savedRun();
  if (command === 'resume') {
    if (!prior) throw new Error('No saved proof. Start with node src/proof.js interrupt');
    if (prior.result) throw new Error('Already complete. Use interrupt for a new exercise.');
    notify('info', 'Checkpoint', 'Next step · ' + prior.checkpoint.nextNodeIds.join(', '));
    return prior.run.at;
  }
  if (prior && !prior.result) throw new Error('Incomplete proof protected. Run node src/proof.js resume');
  if (prior) renameSync(current, join(root, prior.run.at.replaceAll(':', '-')));
  mkdirSync(current, { recursive: true, mode: 0o700 });
  return new Date().toISOString();
}

function interrupt(checkpoint) {
  if (!checkpoint.nextNodeIds.includes('verifier')) return;
  const saved = savedRun();
  const { completedNodeIds, nextNodeIds } = saved.checkpoint;
  if (!completedNodeIds.includes('recovery') || !nextNodeIds.includes('verifier')) {
    throw new Error('Recovery checkpoint is missing. Refusing to interrupt.');
  }
  const { record } = runFiles(current, saved.run.at);
  record('proof.interrupt', { pid: process.pid });
  notify('ok', 'Saved', completedNodeIds.join(' → '));
  notify('warn', 'SIGKILL', 'Stopping only this demo supervisor before verification.');
  notify('info', 'Next command', 'node src/proof.js resume');
  process.kill(process.pid, 'SIGKILL');
}

function summarize(result) {
  const { log } = runFiles(current, result.at);
  const events = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const count = kind => events.filter(e => e.kind === kind).length;
  const steps = events.filter(e => e.kind === 'workflow.step.finished').map(e => e.nodeId);
  const changes = count('candidate.applied');
  const { before, after } = result;
  notify('info', 'Omega', steps.join(' → '));
  notify('info', 'p95 latency', before.p95 + ' ms → ' + after.p95 + ' ms');
  notify('info', 'Throughput', before.throughput + ' → ' + after.throughput + ' lookups/s');
  notify('info', 'Audit log', log);
  if (changes !== 1 || steps.filter(step => step === 'verifier').length !== 1 || !count('completed')) {
    throw new Error('Could not confirm exactly one change and one verification.');
  }
  if (!count('proof.interrupt') || !count('resumed')) {
    throw new Error('Trial completed without the requested interruption. Run interrupt again.');
  }
  if (after.errors || after.incorrect || result.verdict !== 'keep') {
    throw new Error('Recovery was rejected. Review the recorded replay and rollback.');
  }
  notify('ok', 'Verified', changes + ' change · ' + after.count + ' correct results · no duplicate repair');
}

async function demonstrate(command, live) {
  const at = prepare(command);
  notify('info', 'ApexRelRec', command + ' · PID ' + process.pid + ' · isolated SQLite desk');
  notify('info', 'Run ID', at);
  const { gate } = watcher('runs/operator', notify);
  const quality = await gate();
  if (quality === 'BLOCKED') throw new Error('NightWatch blocked changes. Review the local quality checks.');
  if (quality !== 'PASSED') notify('warn', 'Sandbox', 'Local gate unverified. No live model will be called.');
  const propose = proposals(root, live && quality === 'PASSED');
  const path = join(root, 'records.sqlite');
  const db = openAcademy(path);
  const desk = createDesk(path, db, notify);
  try {
    await desk.start();
    const ctx = { db, desk, notify, gate, propose };
    if (command === 'interrupt') ctx.onCheckpoint = interrupt;
    const result = await incident(ctx, current, { at, scenario: 'surge', width: 8, seed: 9, certified: false });
    summarize(result);
  } finally {
    await desk.stop();
    db.close();
  }
}

const [command, ...flags] = process.argv.slice(2);
if (!['interrupt', 'resume'].includes(command) || flags.length > 1 || flags.some(flag => flag !== '--live')) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    await withFileLock(join(root, 'proof.lock'), () => demonstrate(command, flags.includes('--live')), { staleMs: Infinity });
  } catch (error) {
    notify('error', 'Stopped', error.message);
    process.exitCode = 1;
  }
}
