import { existsSync, readFileSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { credit } from './campaign.js';
import { replaceFile } from './store.js';

const scenarios = ['surge','slow','crash','rollback','surge','slow'];
const widths = [8,4,6,12];
const goal = 21600000;
const iso = () => new Date().toISOString();
export const readJson = file => existsSync(file) ? JSON.parse(readFileSync(file,'utf8')) : null;

export function validateTrial(row) {
  const invalid = m => m.count !== 24 || m.errors !== 0 || m.incorrect !== 0 || !Number.isFinite(m.p95) || m.p95 <= 0;
  if (row.gate !== 'PASSED' || !row.proposal.startsWith('Tirion')) throw new Error('Unverified change');
  if (invalid(row.after) || (row.restored && invalid(row.restored))) throw new Error('Replay integrity failed');
  if (row.scenario === 'crash') {
    if (!row.before.offline || row.before.errors !== 24 || row.verdict !== 'restored') throw new Error('Service recovery failed');
  } else if (invalid(row.before)) throw new Error('Baseline integrity failed');
  if (row.scenario === 'rollback' && (!row.restored || row.verdict !== 'rollback')) throw new Error('Regression escaped');
}

export function markdown(s, rows) {
  const groups = scenarios.slice(0,4).map(name => {
    const group = rows.filter(t => t.scenario === name);
    if (!group.length) return '';
    const mean = field => Math.round(group.reduce((n, t) => n + t[field].p95,0) / group.length);
    const first = group[0];
    return [name, group.length, name === 'crash' ? 'offline' : mean('before'), mean('after'), first.verdict].join(' | ');
  });
  const changes = rows.filter(t => t.verdict === 'keep');
  const saved = changes.reduce((n,t) => n + t.before.p95 - t.after.p95,0);
  const checks = rows.reduce((n,t) => n + t.after.count - t.after.errors - t.after.incorrect,0);
  return ['# ApexRelRec · Release rehearsal', '',
    s.startedAt ? s.status + ' · ' + s.startedAt + ' to ' + s.updatedAt : 'Manual exercise · excluded from the shift',
    '', Math.floor(s.activeMs/1000) + ' monitored seconds including intervals between drills. ' +
      s.resumes + ' resumes. ' + s.gaps + ' gaps excluded.', '',
    rows.length + ' drills · ' + checks + ' correct candidate lookups · ' + s.flags + ' unexpected rollbacks.',
    '', 'Exercise | Trials | Mean burst p95 (ms) | Mean candidate p95 (ms) | First decision',
    '---|---|---|---|---', ...groups.filter(Boolean), '',
    'The crash drill intentionally stops the owned process. The rollback drill injects a slow candidate to test rejection.',
    'All settings reset after each drill. Database delay and service time are simulated. Results are fictional.', '',
    '## Operator handoff', '',
    changes.length ? 'Kept changes saved ' + Math.round(saved/changes.length) + ' ms on average at p95.' : 'No capacity recommendation yet.',
    s.reason || (s.flags ? 'Investigate unexpected rollbacks before promotion.' : 'Review capacity and replica health before release.'),
    ...rows.filter(t => t.verdict === 'rollback' && t.scenario !== 'rollback').map(t => '- Inspect trial ' + t.cycle + ': ' + t.diagnosis),
    '', 'Detailed decisions, quality checks and timings are in the accompanying JSONL.', ''].join('\n');
}

export function journal(dir, notify) {
  const path = join(dir, 'watch.json');
  const s = readJson(path) ?? { status:'idle', activeMs:0, nextMs:0, goal, resumes:0, gaps:0, flags:0, rows:[], updatedAt:null };
  let wall = Date.now(), mono = performance.now();
  const running = () => s.status === 'running';
  function save() {
    s.updatedAt = iso();
    replaceFile(path, JSON.stringify(s));
  }
  function output() {
    replaceFile(join(dir,'report.md'), markdown(s,s.rows));
    replaceFile(join(dir,'decisions.jsonl'),s.rows.map(t => JSON.stringify(t) + '\n').join(''));
  }
  function transition(action) {
    const valid = { idle:'start', running:'pause', paused:'resume' };
    if (!action || valid[s.status] !== action) throw new Error('Invalid shift transition');
    if (action === 'start') s.startedAt = iso();
    if (action === 'resume') s.resumes++;
    wall = Date.now();
    mono = performance.now();
    s.status = action === 'pause' ? 'paused' : 'running';
    save();
    output();
    notify('info','NightWatch','Shift ' + s.status);
  }
  function halt(reason) {
    s.status = 'halted';
    s.reason = reason;
    save();
    output();
    notify('error','NightWatch',reason);
  }
  function tick() {
    if (!running()) return;
    const disk = statfsSync(dir);
    if (disk.bavail * disk.bsize < 2 * 1024 ** 3 || process.memoryUsage().rss > 1024 ** 3) {
      halt('Resource limit. Review storage and memory.');
      return;
    }
    const now = Date.now(), at = performance.now();
    const elapsed = credit(now - wall, at - mono);
    if (now - wall > 20000) s.gaps++;
    s.activeMs += elapsed;
    wall = now;
    mono = at;
    save();
  }
  function due() {
    if (!running() || s.activeMs < Math.min(s.nextMs,goal)) return null;
    const index = s.rows.length;
    return { scenario: scenarios[index % scenarios.length], width: widths[index % widths.length], seed: index + 1, certified: true };
  }
  function add(result, startedMs) {
    const row = { cycle: s.rows.length + 1, elapsedMs: startedMs, ...result };
    s.rows.push(row);
    validateTrial(row);
    if (row.verdict === 'rollback' && row.scenario !== 'rollback') s.flags++;
    s.nextMs = s.activeMs + 60000;
    if (startedMs >= goal && Date.now() - Date.parse(s.startedAt) >= goal) {
      s.status = 'complete';
      notify('ok','NightWatch','Six monitored hours complete. Report ready.');
    }
    save();
    output();
  }
  if (running()) {
    s.resumes++;
    save();
    output();
  }
  function status() {
    const { rows, ...rest } = s;
    return { ...rest, count: rows.length };
  }
  return { transition, running, halt, tick, due, add, status, rows: () => s.rows };
}
