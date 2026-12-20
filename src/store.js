import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function replaceFile(path, text) {
  // The rename publishes a whole file or leaves the previous version intact.
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, text, { flag: 'wx', mode: 0o600, flush: true });
  renameSync(temp, path);
}

export function readProgress(dir) {
  try {
    const saved = JSON.parse(readFileSync(join(dir, 'checkpoint.json'), 'utf8'));
    if (new Date(saved.startedAt).toISOString() !== saved.startedAt ||
        typeof saved.checkpoint?.state?.input?.notes !== 'string') {
      throw new Error('Invalid saved run.');
    }
    return saved;
  } catch (cause) {
    if (cause.code === 'ENOENT') return undefined;
    throw new Error('Cannot read checkpoint.json. Restore it or move it aside before starting over.', { cause });
  }
}

export function runFiles(dir, startedAt) {
  const prefix = join(dir, startedAt.replaceAll(':', '-'));
  const report = `${prefix}.md`;
  const log = `${prefix}.jsonl`;

  function record(kind, fields = {}) {
    const entry = { timestamp: new Date().toISOString(), kind, ...fields };
    appendFileSync(log, `${JSON.stringify(entry)}\n`, { mode: 0o600, flush: true });
  }

  function save(checkpoint, completedAt) {
    replaceFile(join(dir, 'checkpoint.json'), JSON.stringify({ startedAt, checkpoint, completedAt }));
  }

  return {
    report, log, memory: `${prefix}.memory.json`, record,
    onEvent({ kind, nodeId, superstep, attempt, workflowRunId }) {
      // Only log metadata. Model text, the notes, and raw exceptions stay out of JSONL.
      if (kind === 'workflow.model.stream' || kind === 'workflow.checkpointed') return;
      record(kind, { nodeId, superstep, attempt, workflowRunId });
    },
    onCheckpoint(checkpoint) {
      save(checkpoint);
      const { phase, superstep, nextNodeIds } = checkpoint;
      record('workflow.checkpointed', { phase, superstep, nextNodeIds });
    },
    publish(checkpoint) {
      const checklist = checkpoint.state.nodes.final;
      if (typeof checklist !== 'string') throw new Error('Missing final checklist.');
      replaceFile(report, `# Daily actions · ${startedAt.slice(0, 10)}\n\n${checklist.trim()}\n`);
      save(checkpoint, new Date().toISOString());
      record('report.written');
    },
  };
}
