import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { resultFor } from './fixture.js';

const workers = Number(process.argv[2]);
if (![1, 4].includes(workers)) throw new Error('Invalid capacity');
const queue = [];
let active = 0;

async function lookup(id, res) {
  const start = performance.now();
  const depth = queue.length + Number(active >= workers);
  if (active >= workers) await new Promise(resolve => queue.push(resolve));
  else active++;
  const wait = Math.round(performance.now() - start);
  await delay(35);
  const next = queue.shift();
  if (next) next();
  else active--;
  res.end(JSON.stringify({ result: resultFor(id), wait, depth }));
}

const portal = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/health') return res.end(JSON.stringify({ workers, active, queued: queue.length }));
  const id = req.url.slice(1);
  if (req.method === 'GET' && resultFor(id)) return void lookup(id, res);
  res.writeHead(404).end('{}');
});
portal.listen(0, '127.0.0.1', () => process.send(portal.address().port));
process.on('disconnect', () => process.exit(0));
