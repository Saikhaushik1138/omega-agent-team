import { AgentWorkflowRunner, OmegaRuntime, withFileLock } from '@future-agi/omega-core';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { team } from './apex.js';
import { runFiles, replaceFile } from './store.js';
import { acceptChange, diagnoseIncident } from './triage.js';
import { faults, healthy, makeBatch, probe } from './desk.js';

const labels = {
  database: 'Slow database path · remove injected latency',
  queue: 'Worker saturation · increase capacity',
  crash: 'Results process offline · restart owned worker',
};

function actions(ctx, run, record) {
  const { desk, db, notify, gate, propose } = ctx;
  const { scenario, seed, width, certified } = run;
  const sample = makeBatch(db, seed);
  const measure = () => probe(desk, sample, width);
  function log(agent, message, level = 'info') {
    record('action', { agent, message, level });
    notify(level, agent, message);
  }
  async function check() {
    const result = await gate();
    if (result === 'BLOCKED' || (certified && result !== 'PASSED')) throw new Error('Release checks blocked a change');
    return result;
  }
  return {
    async observer() {
      log('SurgeSentinel', 'Replaying 24 synthetic results at concurrency ' + width + '.');
      desk.configure(faults[scenario]);
      if (scenario === 'crash') await desk.stop();
      const before = await measure();
      if (before.incorrect || (before.errors && !before.offline)) throw new Error('Unsafe baseline');
      return { before };
    },
    async diagnostician(data) {
      const kind = diagnoseIncident(data.before);
      if (!labels[kind]) throw new Error('No supported repair');
      log('SurgeSentinel', labels[kind], 'warn');
      return { ...data, kind, diagnosis: labels[kind] };
    },
    async nightwatch(data) {
      const status = await check();
      log('NightWatch', 'Tests, dependencies and SonarQube: ' + status, status === 'PASSED' ? 'ok' : 'warn');
      return { ...data, gate: status };
    },
    async engineer(data) {
      const { patch, via } = await propose(data.kind, data.before, data.gate);
      const proposal = via + ' · 4 workers, 0 ms injection' + (patch.restart ? ', restart' : '');
      log('DevResurrect', proposal);
      return { ...data, patch, proposal };
    },
    async recovery(data) {
      const status = await check();
      if (status !== data.gate) throw new Error('Quality status changed');
      const settings = scenario === 'rollback' ? { workers: 1, delayMs: 85 } : data.patch;
      if (scenario === 'rollback') log('DevResurrect', 'Negative control: injecting a regression after the proposal.', 'warn');
      desk.configure(settings);
      await desk.start();
      log('DevResurrect', 'Candidate active. Checkpoint before replay.');
      record('candidate.applied', { settings });
      return { ...data, settings };
    },
    async verifier(data) {
      // Rehydrate desired state on a new process without repeating the decision.
      desk.configure(data.settings);
      await desk.start();
      const after = await measure();
      const ok = acceptChange(data.before, after);
      let restored = null;
      if (!ok) {
        desk.configure(healthy);
        restored = await measure();
        if (restored.errors || restored.incorrect) throw new Error('Restore failed');
      }
      const success = data.kind === 'crash' ? 'restored' : 'keep';
      const verdict = ok ? success : 'rollback';
      log('Verifier', verdict + ' · ' + (24 - after.errors - after.incorrect) + '/24 results matched.', ok ? 'ok' : 'warn');
      return { ...data, after, restored, verdict };
    },
  };
}

async function execute(ctx, dir, run, saved) {
  const files = runFiles(dir, run.at);
  const { agents, providers, workflow } = team(actions(ctx, run, files.record), 'apex-incident');
  const path = join(dir, 'incident.json');
  function onCheckpoint(checkpoint) {
    replaceFile(path, JSON.stringify({ run, checkpoint }));
    files.record('checkpoint', { next: checkpoint.nextNodeIds });
    ctx.onCheckpoint?.(checkpoint);
  }
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ providers }), agents, onCheckpoint, onEvent: files.onEvent,
  });
  const opts = { sessionId: run.at, input: { request: '{}' } };
  let last = saved;
  files.record(saved ? 'resumed' : 'started', run);
  if (!last?.completedNodeIds.includes('final')) {
    const value = last ? await runner.resume(workflow, opts, { checkpoint: last }) : await runner.run(workflow, opts);
    if (value.status !== 'succeeded') throw new Error('Check ' + value.steps.at(-1)?.nodeId + ' before retrying');
    last = value.checkpoints.at(-1);
  }
  const result = { ...run, ...JSON.parse(last.state.nodes.final), endedAt: new Date().toISOString() };
  replaceFile(path, JSON.stringify({ run, result }));
  files.record('completed', { verdict: result.verdict });
  return result;
}

export function incident(ctx, dir, options) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return withFileLock(join(dir, 'incident.lock'), async () => {
    const path = join(dir, 'incident.json');
    const prior = existsSync(path) ? JSON.parse(readFileSync(path)) : null;
    if (prior?.result) return prior.result;
    const run = prior?.run ?? { at: new Date().toISOString(), ...options };
    if (!Object.hasOwn(faults, run.scenario) || ![4,6,8,12].includes(run.width)) throw new Error('Unknown exercise');
    try {
      return await execute(ctx, dir, run, prior?.checkpoint);
    } finally {
      ctx.desk.configure(healthy);
      await ctx.desk.start();
    }
  }, { staleMs: Infinity });
}
