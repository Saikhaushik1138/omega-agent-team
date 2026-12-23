import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { AgentWorkflowRunner, OmegaRuntime } from '@future-agi/omega-core';
import { team } from '../src/apex.js';
import { validateTrial } from '../src/journal.js';
import { acceptChange, diagnoseIncident } from '../src/triage.js';

const execute = promisify(execFile);
const verdicts = new Map([
  ['surge', 'keep'],
  ['slow', 'keep'],
  ['crash', 'restored'],
  ['rollback', 'rollback'],
]);

function proposalSource(proposal) {
  if (typeof proposal === 'string') {
    if (proposal.startsWith('Tirion · ')) return 'fresh';
    if (proposal.startsWith('Tirion cached · ')) return 'cached';
  }
  throw new Error('Expected a Tirion proposal.');
}

function normalize(row) {
  validateTrial(row);
  const { scenario, before, after, restored, verdict } = row;
  const rollback = scenario === 'rollback';
  if (row.certified !== false || row.gate !== 'PASSED') {
    throw new Error('Expected an uncertified local result with a passing gate.');
  }
  if (diagnoseIncident(before) !== row.kind || verdict !== verdicts.get(scenario)) {
    throw new Error('Unexpected diagnosis or verdict.');
  }
  if (acceptChange(before, after) !== !rollback || (restored !== null) !== rollback) {
    throw new Error('Unexpected acceptance or restoration.');
  }

  const final = rollback ? restored : after;
  const beforeMs = before.p95;
  const timings = [after.p95, final.p95];
  if (beforeMs !== null) timings.push(beforeMs);
  const counts = [final.count, final.incorrect, final.errors];
  if (!timings.every(Number.isFinite) || !counts.every(Number.isSafeInteger)) {
    throw new Error('Invalid numeric metrics.');
  }
  return {
    scenario,
    verdict,
    source: proposalSource(row.proposal),
    beforeMs,
    trialMs: after.p95,
    finalMs: final.p95,
    correct: final.count - final.incorrect - final.errors,
  };
}

export function validate(rows) {
  if (!Array.isArray(rows) || rows.length !== verdicts.size) {
    throw new Error('Expected four local results.');
  }
  const remaining = new Set(verdicts.keys());
  const metrics = Array.from(rows, (row) => {
    if (!remaining.delete(row?.scenario)) throw new Error('Unknown or duplicate scenario.');
    return normalize(row);
  });
  if (!metrics.some(({ source }) => source === 'fresh')) {
    throw new Error('At least one fresh Tirion proposal is required.');
  }
  return metrics;
}

async function ask(metrics) {
  const prompt = [
    'Use only these local demo metrics. Do not use tools or access files.',
    'Recommend what an engineer should check before results day.',
    'Write one plain-English sentence under 160 characters.',
    'No numbers, claims about a real public site, markdown or quotes.',
    JSON.stringify(metrics),
  ].join('\n');
  const { stdout } = await execute('tirion', [
    '--prompt-permission-mode', 'fail-on-ask', '--prompt', prompt,
  ], {
    timeout: 75000,
    maxBuffer: 32768,
    env: { HOME: homedir(), PATH: process.env.PATH },
  });
  return stdout.trim();
}

export async function handoff(rows, request = ask) {
  const { agents, providers, workflow } = team({
    async inspect() { return { metrics: validate(rows) }; },
    async summarize({ metrics }) {
      const advice = await request(metrics);
      if (typeof advice !== 'string' || !advice.trim() || advice.length >= 160
        || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>`*_#[\]~]/u.test(advice)) {
        throw new Error('Expected short, single-line plain-text advice.');
      }
      return { metrics, advice };
    },
  }, 'apex-demo-handoff');
  const runner = new AgentWorkflowRunner({ agents, runtime: new OmegaRuntime({ providers }) });
  const result = await runner.run(workflow, {
    sessionId: new Date().toISOString(), input: { request: '{}' },
  });
  if (result.status !== 'succeeded') throw new Error('Handoff workflow failed.');
  return JSON.parse(result.checkpoints.at(-1).state.nodes.final);
}
