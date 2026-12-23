import { fork } from 'node:child_process';
import { once } from 'node:events';
import { basename, dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { deskDatabases, sampleAt } from './academy.js';
import { summarize } from './rehearsal.js';

export const healthy = { workers: 4, delayMs: 0 };
export const faults = {
  surge: { workers: 1, delayMs: 0 },
  crash: healthy,
  slow: { workers: 4, delayMs: 85 },
  rollback: { workers: 1, delayMs: 0 },
};

export function createDesk(path, db, notify) {
  const directory = dirname(resolve(path));
  const database = Object.keys(deskDatabases).find(key => deskDatabases[key] === basename(path));
  if (!database) throw new Error('Unknown results database');
  let child, next = 0, restarts = 0, requests = 0, errors = 0, dbMs = 0;
  let online = false, config = healthy, closing = false, repair;
  const pending = new Map(), queue = [], window = [];
  function finish(job, response) {
    clearTimeout(job.timer);
    pending.delete(job.ticket);
    const ms = Math.ceil(performance.now() - job.start);
    window.push({ ms, time: Date.now() });
    if (!response?.student) errors++;
    if (response) dbMs = Math.round(response.dbMs * 100) / 100;
    job.resolve({ ms, wait: job.wait, depth: job.depth, ...response });
  }
  function pump() {
    if (!online) return;
    while (queue.length && pending.size < config.workers) {
      const job = queue.shift();
      job.wait = Math.round(performance.now() - job.start);
      pending.set(job.ticket, job);
      job.timer = setTimeout(() => {
        finish(job);
        pump();
      }, 4000);
      child.send({ ticket: job.ticket, ...job.credentials, delayMs: config.delayMs }, err => {
        if (err && pending.has(job.ticket)) finish(job);
      });
    }
  }
  function disconnected(worker) {
    if (worker !== child) return;
    online = false;
    for (const job of [...pending.values(), ...queue.splice(0)]) finish(job);
    if (!closing && !repair) {
      notify('warn','DevResurrect','Unexpected exit. Restarting the owned results process.');
      start().catch(() => notify('error','DevResurrect','Supervisor could not restart the results process.'));
    }
  }
  async function spawnWorker() {
    if (child) restarts++;
    const worker = fork(new URL('./desk-worker.js', import.meta.url), [], {
      cwd: directory,
      execArgv: [],
      env: { PATH: process.env.PATH, APEX_DESK_DATABASE: database },
      stdio: ['ignore','ignore','inherit','ipc'],
    });
    child = worker;
    worker.on('exit', () => disconnected(worker));
    worker.on('error', () => notify('error','DevResurrect','Results process failed.'));
    const [msg] = await once(worker, 'message', { signal: AbortSignal.timeout(8000) });
    if (!msg.ready || !worker.connected) throw new Error('Invalid worker health');
    worker.on('message', response => {
      const job = pending.get(response.ticket);
      if (job) finish(job, response);
      pump();
    });
    online = true;
    pump();
  }
  function start() {
    if (online) return Promise.resolve();
    closing = false;
    repair ??= spawnWorker().finally(() => { repair = undefined; });
    return repair;
  }
  async function stop() {
    closing = true;
    online = false;
    if (child?.connected) {
      const exit = once(child, 'exit', { signal: AbortSignal.timeout(5000) });
      child.kill();
      await exit;
    }
  }
  function query(id, dob) {
    requests++;
    if (!online || queue.length >= 48) {
      errors++;
      return Promise.resolve({ ms: 0, unavailable: true });
    }
    return new Promise(resolve => {
      const depth = queue.length + Number(pending.size >= config.workers);
      queue.push({ ticket: ++next, start: performance.now(), credentials: { id, dob }, depth, resolve });
      pump();
    });
  }
  function stats() {
    const now = Date.now();
    while (window.length && window[0].time < now - 5000) window.shift();
    const sorted = window.map(row => row.ms).sort((a,b) => a-b);
    const health = db.health();
    return { online, workers: config.workers, active: pending.size, queued: queue.length, restarts, requests, errors,
      p95: sorted[Math.ceil(sorted.length * .95)-1] ?? 0, rps: sorted.length / 5, students: health.students, dbMs, dbOk: health.ok };
  }
  function configure(value) {
    if (![1,4].includes(value.workers) || ![0,85].includes(value.delayMs)) throw new Error('Unsafe desk setting');
    config = { workers: value.workers, delayMs: value.delayMs };
    pump();
  }
  return { start, stop, query, configure, stats };
}

export function makeBatch(db, seed) {
  return Array.from({ length: 24 }, (_, i) => {
    const { id, dob } = sampleAt((seed * 137 + i * 331) % 10000);
    const expected = db.lookup(id,dob);
    if (!expected) throw new Error('Release is not available');
    return { id, dob, expected };
  });
}

export async function probe(desk, batch, width) {
  const rows = [];
  const started = performance.now();
  async function lookup({ id, dob, expected }) {
    const response = await desk.query(id, dob);
    if (!response.student) throw new Error('No result');
    return { ...response, correct: isDeepStrictEqual(response.student, expected) };
  }
  for (let i=0; i<batch.length; i+=width) {
    rows.push(...await Promise.allSettled(batch.slice(i,i+width).map(lookup)));
  }
  const result = summarize(rows, Math.max(1, performance.now() - started));
  const dbTimes = rows.filter(r => r.status === 'fulfilled').map(r => r.value.dbMs);
  return { ...result, offline: !desk.stats().online, dbMs: Math.round(Math.max(0, ...dbTimes)) };
}
