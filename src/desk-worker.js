import { setTimeout as delay } from 'node:timers/promises';
import { openAcademy } from './academy.js';

// Only the supervisor can address this process. No external server or shell.
const db = openAcademy(process.argv[2]);
process.on('disconnect', () => process.exit(0));
process.on('message', async ({ ticket, id, dob, delayMs }) => {
  await delay(32); // Fixed service time in the simulation.
  const start = performance.now();
  await delay(delayMs);
  const student = db.lookup(id, dob);
  if (process.connected) process.send({ ticket, student, dbMs: performance.now() - start });
});
process.send({ ready: db.health().ok });
