import { fork } from 'node:child_process';
import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
import { ids, resultFor } from './fixture.js';

export function createPortal(record) {
  let child, base, capacity;
  function stop() {
    if (child?.connected) child.kill();
    child = undefined;
  }
  async function ensure(workers) {
    if (child?.connected && capacity === workers) return;
    stop();
    child = fork(new URL('./portal.js', import.meta.url), [String(workers)], { execArgv: [] });
    const [port] = await once(child, 'message', { signal: AbortSignal.timeout(5000) });
    base = 'http://127.0.0.1:' + port;
    const health = await get('health');
    if (health.workers !== workers) throw new Error('Capacity mismatch');
    capacity = workers;
    record('portal.ready', { workers });
  }
  async function get(id) {
    const response = await fetch(base + '/' + id, { signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (!response.ok) throw new Error('Portal unavailable');
    return response.json();
  }
  async function query(id) {
    const start = performance.now();
    const { result, wait, depth } = await get(id);
    return { ms: Math.round(performance.now() - start), wait, depth, correct: isDeepStrictEqual(result, resultFor(id)) };
  }
  async function measure(workers, width) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await ensure(workers);
      const start = performance.now();
      const rows = [];
      for (let i = 0; i < ids.length; i += width) {
        rows.push(...await Promise.allSettled(ids.slice(i, i + width).map(query)));
        if (!child.connected) break;
      }
      if (child.connected) return summarize(rows, performance.now() - start);
      record('portal.interrupted', { workers });
    }
    throw new Error('Portal repeatedly stopped');
  }
  return { ensure, measure, stop };
}

export function summarize(rows, elapsed) {
  const ok = rows.filter(r => r.status === 'fulfilled').map(r => r.value).sort((a,b) => a.ms - b.ms);
  const errors = rows.length - ok.length;
  return {
    count: rows.length, errors, errorRate: errors / rows.length,
    incorrect: ok.filter(r => !r.correct).length,
    p95: ok[Math.ceil(ok.length * .95) - 1]?.ms ?? null,
    throughput: Math.round(ok.length * 1000 / elapsed),
    depth: Math.max(0, ...ok.map(r => r.depth)), wait: Math.max(0, ...ok.map(r => r.wait)),
  };
}

export function decide(before, after) {
  return after.count === before.count && after.incorrect === 0 && after.errors === 0 &&
    after.p95 !== null && after.p95 < before.p95 ? 'keep' : 'rollback';
}
