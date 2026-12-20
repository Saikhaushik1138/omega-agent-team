import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, agentStep, defineWorkflow, inputStep, outputStep, withFileLock } from '@future-agi/omega-core';
import { agent } from '@future-agi/omega-sdk';
import { replaceFile, runFiles } from './store.js';
import { createPortal, decide } from './rehearsal.js';

function operations(portal, record, width) {
  return {
    async observer() {
      const normal = await portal.measure(1, 1);
      const before = await portal.measure(1, width);
      record('observed', { normal, before });
      return { original: 1, normal, before, width };
    },
    async recovery(data) {
      const { before, normal } = data;
      if (before.incorrect || normal.incorrect || before.errors || normal.errors) throw new Error('Unsafe baseline');
      const congested = before.depth >= 3 && before.wait > 60 && before.p95 > normal.p95;
      const candidate = congested ? 4 : data.original;
      await portal.ensure(candidate);
      record('capacity.selected', { candidate });
      return { ...data, candidate };
    },
    async verifier(data) {
      const after = await portal.measure(data.candidate, data.width ?? 8);
      const verdict = data.original === data.candidate ? 'unchanged' : decide(data.before, after);
      const workers = verdict === 'keep' ? data.candidate : data.original;
      await portal.ensure(workers);
      record('verified', { after, verdict, workers });
      return { ...data, after, verdict, workers };
    },
  };
}

export function team(actions, id = 'apex-rehearsal') {
  const agents = [];
  const providers = new ProviderRegistry();
  const steps = [inputStep()];
  let inputFrom = 'input.request';
  for (const [id, execute] of Object.entries(actions)) {
    const model = 'local-' + id;
    providers.register({
      id: model, supports: ['text'],
      async generate({ messages }) {
        const request = messages.findLast(m => m.role === 'user').content;
        return { content: JSON.stringify(await execute(JSON.parse(request))) };
      },
    });
    const spec = agent({ id, name: id, model, tools: [], instructions: 'Process the local rehearsal metrics.' }).spec;
    agents.push(spec);
    steps.push(agentStep(id, spec, { inputFrom }));
    inputFrom = 'nodes.' + id + '.content';
  }
  steps.push(outputStep('final', { inputFrom }));
  const { workflow } = defineWorkflow({ id, name: 'ApexRelRec', steps });
  return { agents, providers, workflow };
}

function report(data) {
  const rows = ['normal', 'before', 'after'].map(key => {
    const m = data[key];
    return [key, m.p95, m.throughput, m.errors, m.incorrect, m.depth, m.wait].join(' | ');
  });
  const action = {
    keep: 'Retain four workers for the next trial. Latency improved with all records correct.',
    rollback: 'Restore one worker. Review failed checks or lack of improvement before retrying.',
    unchanged: 'Leave capacity unchanged. The queue did not meet the congestion threshold.',
  };
  return ['# ApexRelRec · ' + data.startedAt, '', action[data.verdict], '',
    'Phase | p95 ms | Lookups/s | Errors | Wrong results | Peak queue | Max wait ms',
    '---|---|---|---|---|---|---', ...rows, '', 'Synthetic local rehearsal. No production changes.', ''].join('\n');
}

async function run(dir, hook, width) {
  const path = join(dir, 'state.json');
  const prior = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  const saved = prior?.done ? null : prior;
  const startedAt = saved?.startedAt ?? new Date().toISOString();
  const files = runFiles(dir, startedAt);
  const portal = createPortal(files.record);
  const { agents, providers, workflow } = team(operations(portal, files.record, width));
  const runner = new AgentWorkflowRunner({ agents, runtime: new OmegaRuntime({ providers }), onCheckpoint, onEvent: files.onEvent });
  function onCheckpoint(checkpoint) {
    replaceFile(path, JSON.stringify({ startedAt, checkpoint }));
    files.record('checkpoint', { next: checkpoint.nextNodeIds });
    hook(checkpoint);
  }
  const options = { sessionId: startedAt, input: { request: '{}' } };
  try {
    files.record(saved ? 'resumed' : 'started', { startedAt });
    let last = saved?.checkpoint;
    if (!last?.completedNodeIds.includes('final')) {
      const result = saved ? await runner.resume(workflow, options, { checkpoint: last }) : await runner.run(workflow, options);
      if (result.status !== 'succeeded') throw new Error('Rehearsal failed at ' + result.steps.at(-1)?.nodeId);
      last = result.checkpoints.at(-1);
    }
    const data = { startedAt, ...JSON.parse(last.state.nodes.final) };
    replaceFile(files.report, report(data));
    replaceFile(path, JSON.stringify({ startedAt, done: true, data }));
    files.record('completed', { verdict: data.verdict });
    return data;
  } finally {
    portal.stop();
  }
}

export function rehearse(dir = 'runs/apex', hook = () => undefined, width = 8) {
  if (![2, 4, 6, 8, 12].includes(width)) throw new Error('Unsupported concurrency');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return withFileLock(join(dir, 'run.lock'), () => run(dir, hook, width), { staleMs: Infinity });
}
