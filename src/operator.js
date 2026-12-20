import { cpus, totalmem, freemem } from 'node:os';
import { join } from 'node:path';
import { appendFileSync } from 'node:fs';
import { incident } from './incident.js';
import { proposals, watcher } from './nightwatch.js';
import { createDesk, faults } from './desk.js';
import { journal, readJson, markdown } from './journal.js';
import { replaceFile } from './store.js';

const iso = () => new Date().toISOString();
function counters() {
  const times = cpus().map(cpu => cpu.times);
  const idle = times.reduce((n,t) => n + t.idle,0);
  const total = times.reduce((n,t) => n + Object.values(t).reduce((a,b) => a+b,0),0);
  return { idle, total };
}
function telemetry(desk) {
  const history = [];
  let previous = counters();
  return function sample() {
    const next = counters();
    const cpu = Math.round(100 * (1 - (next.idle - previous.idle) / Math.max(1,next.total - previous.total)));
    previous = next;
    const ram = Math.round(100 * (1 - freemem()/totalmem()));
    const { p95, rps, errors, active } = desk.stats();
    history.push({ at:iso(), cpu, ram, p95, rps, errors, active });
    if (history.length > 90) history.shift();
    return history;
  };
}

function logbook(dir) {
  const events = readJson(join(dir,'events.json')) ?? [];
  function notify(level, agent, message) {
    const entry = { at: iso(), level, agent, message };
    events.unshift(entry);
    events.splice(60);
    replaceFile(join(dir,'events.json'), JSON.stringify(events));
    appendFileSync(join(dir,'operations.jsonl'), JSON.stringify(entry) + '\n', { mode:0o600 });
  }
  return { events, notify };
}

function agentList(events, busy) {
  return ['SurgeSentinel','NightWatch','DevResurrect','Verifier'].map(name => ({
    name, status: busy && events[0]?.agent === name ? 'active' : 'idle',
    detail: events.find(e => e.agent === name)?.message ?? 'Ready for rehearsal',
  }));
}

export async function operator(dir, db, path, live) {
  const { notify, events } = logbook(dir);
  const desk = createDesk(path, db, notify);
  await desk.start();
  const shift = journal(dir,notify);
  const quality = watcher(dir,notify);
  const propose = proposals(dir,live);
  const sample = telemetry(desk);
  const history = sample();
  const file = join(dir,'latest.json');
  let last = readJson(file), job, closing = false;
  const ctx = { desk, db, notify, gate: quality.gate, propose };
  const base = readJson('runs/shift/live.json');
  const baseline = { count: base?.count ?? 0, activeMs: base?.activeMs ?? 0 };

  function submit(options) {
    const startedMs = shift.status().activeMs;
    const subdir = options.certified ? 'trial-' + options.seed : 'manual-' + Date.now();
    job = incident(ctx, join(dir,subdir), options).then(result => {
      last = result;
      replaceFile(file, JSON.stringify(result));
      if (options.certified) shift.add(result, startedMs);
    }).catch(error => {
      if (options.certified) shift.halt(error.message);
      else notify('error','Verifier',error.message);
    }).finally(() => { job = undefined; });
  }
  function tick() {
    sample();
    shift.tick();
    const options = shift.due();
    if (!job && options) submit(options);
  }
  const timer = setInterval(() => {
    try { tick(); } catch (error) {
      clearInterval(timer);
      shift.halt(error.message);
    }
  },2000);
  notify('info','NightWatch','Results service ready · 10,000 fictional students.');
  function status() {
    return {
      live, now:iso(), uptime:Math.round(process.uptime()), cpu:history.at(-1).cpu, ram:history.at(-1).ram,
      memoryMB:Math.round(process.memoryUsage().rss/1048576), portal:desk.stats(), history,
      publication:db.publication(), events, agents:agentList(events, job || quality.status().running),
      busy:Boolean(job), phase:job ? events[0].message : 'Ready for a drill', last,
      quality:quality.status(), shift:shift.status(), baseline, model:live ? 'Omega · Tirion enabled' : 'Omega · local policy',
    };
  }

  async function changeShift(action) {
    if (action !== 'pause') {
      if (!live) throw new Error('Use the Tirion-enabled operator for a timed run.');
      if (!db.publication().published || job) throw new Error('Publish results and wait for the active rehearsal.');
      if (await quality.gate() !== 'PASSED') throw new Error('Run checks in Administration first. All three must pass.');
      if (job || quality.status().running || !db.publication().published) throw new Error('Service state changed. Retry.');
    }
    shift.transition(action);
  }
  function control(route, input) {
    if (closing) throw new Error('Service is shutting down');
    if (route === '/api/shift') return changeShift(input.action);
    if (job || shift.running() || quality.status().running) throw new Error('The operator is busy.');
    if (route === '/api/quality') {
      quality.run().catch(() => notify('error','NightWatch','Review the local quality log.'));
    } else if (route === '/api/publication') {
      db.publish(input.at);
      notify('info','NightWatch', input.at ? 'Release time set to ' + input.at : 'Results withdrawn.');
    } else if (route === '/api/drill' && Object.hasOwn(faults, input.scenario)) {
      if (!db.publication().published) throw new Error('Publish results before the rehearsal.');
      submit({ scenario:input.scenario, seed:0, width:8, certified:false });
    } else throw new Error('Unknown operator action');
  }
  async function close() {
    closing = true;
    clearInterval(timer);
    await job;
    await desk.stop();
    db.close();
  }
  function download(log) {
    const rows = shift.rows().length ? shift.rows() : [last].filter(Boolean);
    return log ? rows.map(t => JSON.stringify(t) + '\n').join('') : markdown(shift.status(),rows);
  }
  return { status, control, close, download, desk };
}
