import { runDaily } from '../src/run.js';
import { createTeam } from '../src/team.js';

// Only the test's disposable child process reaches this branch.
if (process.argv[2] === '--interrupt') {
  if (process.argv.length !== 3) throw new Error('Usage: node stop-at-plan.js --interrupt');
  const team = createTeam();
  team.providers.get('local-planner').generate = () => process.kill(process.pid, 'SIGKILL');
  // The parent sets cwd to the private fixture containing notes.md and the default runs/.
  await runDaily({ team, notesFile: 'notes.md' });
}
