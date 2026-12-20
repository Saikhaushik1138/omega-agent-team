import { runDaily } from './run.js';
import { createTeam } from './team.js';

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--new')) {
    throw new Error('Usage: npm start [-- --new]');
  }
  const result = await runDaily({
    team: createTeam(process.env),
    notesFile: process.env.NOTES_FILE || undefined,
    fresh: args.includes('--new'),
  });
  console.log(`Run ${result.status}. Checklist: ${result.report}\nLog: ${result.log}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
