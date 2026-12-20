import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentWorkflowRunner, OmegaRuntime, withFileLock } from '@future-agi/omega-core';
import { FileMemoryStore } from '@future-agi/omega-memory';
import { readProgress, runFiles } from './store.js';
import { createTeam } from './team.js';

async function execute({ files, team, notesFile, checkpoint, sessionId }) {
  const { agents, providers, workflow } = team;
  const models = agents.map(spec => spec.model);
  const input = checkpoint?.state.input ?? { notes: readFileSync(notesFile, 'utf8'), models };
  if (models.some((model, i) => model !== input.models[i])) {
    throw new Error('Restore the original model settings to resume this run.');
  }
  const runtime = new OmegaRuntime({ providers, memory: new FileMemoryStore(files.memory) });
  const runner = new AgentWorkflowRunner({
    agents, runtime, onEvent: files.onEvent, onCheckpoint: files.onCheckpoint,
  });
  const result = checkpoint
    ? await runner.resume(workflow, { input, sessionId }, { checkpoint })
    : await runner.run(workflow, { input, sessionId });
  if (result.status !== 'succeeded') {
    const step = result.steps.findLast(s => s.status === 'failed');
    throw new Error(`Workflow ${result.status} at ${step?.nodeId ?? 'startup'}. Check the settings and restart to retry.`);
  }
  return result.checkpoints.at(-1);
}

async function runLocked({ dir, notesFile, team, now, fresh }) {
  const saved = readProgress(dir);
  const pending = saved && !saved.completedAt;
  if (pending && fresh) throw new Error('A run is unfinished. Restart without --new to resume it.');

  const today = now.toISOString();
  const sameDay = saved?.startedAt.slice(0, 10) === today.slice(0, 10);
  const current = pending || (sameDay && !fresh) ? saved : undefined;
  const startedAt = current?.startedAt ?? today;
  const files = runFiles(dir, startedAt);
  const paths = { report: files.report, log: files.log };
  if (current?.completedAt && existsSync(files.report)) {
    files.record('run.skipped');
    return { ...paths, status: 'already completed' };
  }

  const status = current ? 'resumed' : 'started';
  files.record(`run.${status}`);
  try {
    // A kill between the last Omega checkpoint and the report rename needs only publication.
    let checkpoint = current?.checkpoint;
    if (!checkpoint?.completedNodeIds.includes('final')) {
      checkpoint = await execute({ files, team, notesFile, checkpoint, sessionId: startedAt });
    }
    files.publish(checkpoint);
    return { ...paths, status: current ? 'resumed' : 'completed' };
  } catch (error) {
    files.record('run.failed');
    throw error;
  }
}

export function runDaily({
  dir = 'runs', notesFile = 'notes.example.md', team = createTeam(), now = new Date(), fresh = false,
} = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // A dead process's lock is reclaimed immediately. Never take over a live model call just for being slow.
  return withFileLock(join(dir, 'run.lock'), () => runLocked({ dir, notesFile, team, now, fresh }), {
    staleMs: Infinity,
  });
}
