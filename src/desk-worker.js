import { setTimeout as delay } from 'node:timers/promises';
import { deskDatabases, openAcademy } from './academy.js';

if (!process.connected || process.argv.length !== 2) {
  throw new Error('Start the results worker through the supervisor without arguments');
}
const database = process.env.APEX_DESK_DATABASE;
if (!Object.hasOwn(deskDatabases, database)) throw new Error('Unknown results database');
const db = openAcademy(deskDatabases[database]);
process.on('disconnect', () => process.exit(0));
process.on('message', async ({ ticket, id, dob, delayMs }) => {
  await delay(32); // Fixed service time in the simulation.
  const start = performance.now();
  await delay(delayMs);
  const student = db.lookup(id, dob);
  if (process.connected) process.send({ ticket, student, dbMs: performance.now() - start });
});
process.send({ ready: db.health().ok });
