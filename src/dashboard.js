import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { rehearse } from './apex.js';
import { resultFor } from './fixture.js';

const page = readFileSync(new URL('./dashboard.html', import.meta.url));
const statePath = 'runs/apex/state.json';
const host = '127.0.0.1:4317';
let busy = false;

function shift() {
  const dir = 'runs/shift/';
  const read = name => existsSync(dir + name) ? JSON.parse(readFileSync(dir + name)) : {};
  const live = read('live.json');
  const pulse = read('pulse.json');
  if (pulse.updatedAt > live.updatedAt) Object.assign(live, pulse);
  if (['waiting','measuring','running'].includes(live.status) && Date.now() - Date.parse(live.updatedAt) > 35000) {
    live.status = 'stale';
  }
  return live;
}

async function route(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.headers.host !== host) return res.writeHead(403).end();
  if (req.method === 'GET' && req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'GET' && req.url === '/shift') return res.end(JSON.stringify(shift()));
  if (req.method === 'GET' && req.url === '/latest') {
    const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath)) : {};
    return res.end(JSON.stringify({ data: state.data, pending: Boolean(state.checkpoint) }));
  }
  if (req.method === 'GET' && req.url.startsWith('/result/')) {
    return res.end(JSON.stringify(resultFor(req.url.slice(8))));
  }
  if (req.method !== 'POST' || req.url !== '/run') return res.writeHead(404).end();
  if (req.headers.origin !== 'http://127.0.0.1:4317' || req.headers['x-apex'] !== 'run') return res.writeHead(403).end();
  if (busy) return res.writeHead(409).end();
  busy = true;
  try {
    res.end(JSON.stringify({ data: await rehearse() }));
  } finally {
    busy = false;
  }
}

createServer((req, res) => {
  route(req, res).catch(error => {
    console.error(error.message);
    res.writeHead(500).end();
  });
}).listen(4317, '127.0.0.1', () => console.log('ApexRelRec http://' + host));
