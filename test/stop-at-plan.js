import { runDaily } from '../src/run.js';
import { createTeam } from '../src/team.js';

// Only the test's disposable child process reaches this branch.
if (process.argv[2] === '--interrupt') {
  const team = createTeam();
  team.providers.get('local-planner').generate = () => process.kill(process.pid, 'SIGKILL');
  await runDaily({ team, dir: process.argv[3], notesFile: process.argv[4] });
}
