import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openAcademy, samples, marksheet } from './academy.js';
import { operator } from './operator.js';

const pages = new Map([
  ['/','index.html'],['/student','student.html'],['/console.css','console.css'],
  ['/student.css','student.css'],['/student.js','student.js'],['/console.js','console.js'],
]);
const mime = { html:'text/html',css:'text/css',js:'text/javascript' };

function error(res, code, message) {
  res.writeHead(code).end(JSON.stringify({ error:message }));
}

function get(route,res,ops,db) {
  if (pages.has(route)) {
    const asset = pages.get(route);
    const body = readFileSync(new URL('./web/' + asset, import.meta.url));
    res.setHeader('Content-Type',mime[asset.split('.').at(-1)] + '; charset=utf-8');
    return res.end(body);
  }
  if (route === '/api/status') return res.end(JSON.stringify(ops.status()));
  if (route === '/api/academic') return res.end(JSON.stringify({ ...db.publication(), samples }));
  if (route === '/report' || route === '/log') {
    const log = route === '/log';
    res.setHeader('Content-Disposition','attachment; filename=' + (log ? 'activity.jsonl' : 'report.md'));
    res.setHeader('Content-Type','text/plain; charset=utf-8');
    return res.end(ops.download(log));
  }
  error(res,404,'Unknown resource');
}

async function result(res, input, pdf, db, desk) {
  if (!db.publication().published) return error(res,403,'Results have not been released.');
  if (typeof input.id !== 'string' || typeof input.dob !== 'string') return error(res,400,'Enter a registration number and date of birth.');
  const response = await desk.query(input.id,input.dob);
  if (response.unavailable) return error(res,503,'Service restarting. Please retry.');
  if (!response.student || !db.publication().published) return error(res,404,'Check the registration number and date of birth.');
  if (!pdf) return res.end(JSON.stringify({student:response.student}));
  const body = marksheet(response.student);
  res.setHeader('Content-Type','application/pdf');
  res.setHeader('Content-Disposition','attachment; filename=Northbridge-' + response.student.id + '.pdf');
  res.end(body);
}

async function post(req,res,ops,db) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2048) return error(res,413,'Request too large.');
  }
  const input = JSON.parse(body);
  if (req.url === '/api/result' || req.url === '/api/marksheet') return result(res,input,req.url === '/api/marksheet',db,ops.desk);
  await ops.control(req.url, input);
  res.end('{"ok":true}');
}

export async function openStudio({ dir, port, live = false }) {
  mkdirSync(dir, {recursive:true,mode:0o700});
  const path = join(dir,'academy.sqlite');
  const db = openAcademy(path);
  const ops = await operator(dir, db, path, live);
  let host;
  const server = createServer({ requestTimeout:10000 }, (req,res) => {
    res.setHeader('Content-Type','application/json');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    if (req.headers.host !== host) return error(res,403,'Local access only');
    if (req.method === 'GET') return get(req.url,res,ops,db);
    if (req.method !== 'POST' || req.headers.origin !== 'http://127.0.0.1:' + server.address().port ||
        req.headers['x-apex'] !== 'run') return error(res,403,'Use this local console.');
    post(req,res,ops,db).catch(e => {
      const message = e instanceof SyntaxError || e instanceof TypeError ? 'Invalid request.' : e.message;
      error(res,400,message);
    });
  });
  try {
    server.listen(port,'127.0.0.1');
    await once(server,'listening');
    host = '127.0.0.1:' + server.address().port;
  } catch (err) {
    await ops.close();
    throw err;
  }
  async function close() {
    await new Promise(resolve => server.close(resolve));
    await ops.close();
  }
  return { url:'http://127.0.0.1:' + server.address().port, close };
}
