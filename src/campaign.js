import { existsSync, mkdirSync, readFileSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { withFileLock } from '@future-agi/omega-core';
import { rehearse } from './apex.js';
import { replaceFile } from './store.js';
import { diagnose, forecast } from './diagnosis.js';

const goal = 6 * 60 * 60 * 1000;
const interval = 60000;
const widths = [8, 2, 12, 4, 6];
const read = path => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
const iso = () => new Date().toISOString();

export function credit(wall, monotonic) {
  if (wall < 0 || wall > 20000 || monotonic > 20000) return 0;
  return Math.max(0, Math.floor(Math.min(wall, monotonic)));
}

function summary(state) {
  const rows = state.trials;
  const kept = rows.filter(t => t.verdict === 'keep');
  const issues = rows.filter(t => !['worker queue','light load'].includes(t.diagnosis));
  const mean = key => Math.round(kept.reduce((sum,t) => sum + t[key].p95, 0) / kept.length);
  return ['# ApexRelRec · Shift report', '', state.status + ' · started ' + state.startedAt,
    'Last update ' + state.updatedAt, '',
    rows.length + ' completed trials, ' + kept.length + ' successful capacity increases, ' + issues.length + ' flags.',
    kept.length ? 'Mean trial p95 for kept changes reduced from ' + mean('before') + ' to ' + mean('after') + ' ms.' : 'No verified improvements yet.',
    'Supervised time including scheduled waits: ' + Math.floor(state.activeMs / 1000) + ' seconds. Target: 21600 seconds.',
    'Resumes: ' + state.resumes + '. Excluded timing gaps: ' + state.gaps + '.', '',
    state.reason ?? (issues.length ? 'Review flagged cycles before changing capacity.' : 'Continue monitoring the queue.'),
    ...issues.map(t => '- Trial ' + t.cycle + ' — ' + t.diagnosis), '',
    'Synthetic loopback exercise only. Each trial resets capacity. No production changes.', ''].join('\n');
}

function publish(dir, state) {
  const { trials, ...status } = state;
  replaceFile(join(dir, 'activity.jsonl'), trials.map(t => JSON.stringify(t) + '\n').join(''));
  replaceFile(join(dir, 'morning.md'), summary(state));
  replaceFile(join(dir, 'live.json'), JSON.stringify({ ...status, count: trials.length, recent: trials.slice(-12) }));
}

async function cycle(dir, state) {
  const cycle = state.trials.length + 1;
  const width = widths[(cycle - 1) % widths.length];
  const folder = join(dir, 'trial-' + cycle);
  const saved = read(join(folder, 'state.json'));
  const model = forecast(state.trials, width);
  const data = saved?.done ? saved.data : await rehearse(folder, undefined, width);
  const diagnosis = diagnose(data, model);
  state.trials.push({ cycle, ...data, diagnosis, model, endedAt: iso(), elapsedMs: state.activeMs });
  state.nextMs = state.activeMs + interval;
  if (diagnosis === 'integrity failure') throw new Error('Result integrity check failed');
}

function guard(dir) {
  const disk = statfsSync(dir);
  if (disk.bavail * disk.bsize < 2 * 1024 ** 3) throw new Error('Under 2 GiB free');
  if (process.memoryUsage().rss > 1024 ** 3) throw new Error('Supervisor exceeded 1 GiB');
}

async function supervise(dir, { once, check }) {
  const path = join(dir, 'campaign.json');
  const state = read(path) ?? { startedAt: iso(), activeMs: 0, nextMs: 0, trials: [], resumes: 0, gaps: 0, goal };
  if (['complete','halted'].includes(state.status)) return state;
  if (state.status) state.resumes++;
  let wall = Date.now(), mono = performance.now();
  function save(status, full = false) {
    state.status = status;
    state.updatedAt = iso();
    replaceFile(path, JSON.stringify(state));
    if (full) publish(dir, state);
    else replaceFile(join(dir, 'pulse.json'), JSON.stringify({ updatedAt: state.updatedAt, activeMs: state.activeMs, status }));
  }
  try {
    save('running', true);
    do {
      check(dir);
      const now = Date.now(), tick = performance.now();
      const elapsed = credit(now - wall, tick - mono);
      if (!elapsed && now - wall > 20000) state.gaps++;
      state.activeMs += elapsed;
      wall = now;
      mono = tick;
      if (state.activeMs >= state.nextMs || state.activeMs >= goal) {
        save('measuring');
        await cycle(dir, state);
        save('waiting', true);
        if (state.activeMs >= goal || once) break;
      }
      save('waiting');
      if (once) break;
      await sleep(10000);
    } while (state.activeMs < goal);
    save(state.activeMs >= goal ? 'complete' : 'paused', true);
    return state;
  } catch (error) {
    state.reason = error.message;
    save('halted', true);
    throw error;
  }
}

export function campaign(dir, { once = false, check = guard } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return withFileLock(join(dir, 'supervisor.lock'), () => supervise(dir, { once, check }), { staleMs: Infinity });
}
