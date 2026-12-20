import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { journal, validateTrial } from '../src/journal.js';
import { openStudio } from '../src/studio.js';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(),'northbridge-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

const sample = { count:24, errors:0, incorrect:0, p95:70 };
const row = { gate:'PASSED', scenario:'surge', proposal:'Tirion · 4 workers', before:{ ...sample, p95:200 }, after: sample, verdict:'keep' };

test('shift evidence rejects incomplete responses, bypasses and failed recovery', () => {
  validateTrial(row);
  for (const change of [{gate:'UNVERIFIED'},{proposal:'Offline'},{scenario:'rollback'},
    {scenario:'crash'}, {before:{}}, {after:{ ...sample,errors:2 }}, {restored:{}}]) {
    assert.throws(() => validateTrial({ ...row,...change }));
  }
  validateTrial({ ...row, scenario:'crash', before:{offline:true,errors:24}, verdict:'restored' });
});

test('journal owns a unique trial until acknowledged and preserves progress', t => {
  const dir = workspace(t);
  const note = t.mock.fn();
  let j = journal(dir,note);
  assert.equal(j.due(),null);
  assert.throws(() => j.transition('pause'));
  j.transition('start');
  j.tick();
  const opts = j.due();
  j = journal(dir,note);
  assert.deepEqual(j.due(),opts);
  j.add(row,0);
  assert.equal(j.due(),null);
  j.transition('pause');
  j.tick();
  j.transition('resume');
  assert.equal(j.status().resumes,2);
  const path = join(dir,'watch.json');
  const state = JSON.parse(readFileSync(path));
  // Test only the boundary condition in a disposable directory. No production time override.
  state.startedAt = new Date(Date.now()-state.goal-100).toISOString();
  state.activeMs = state.goal;
  writeFileSync(path,JSON.stringify(state));
  j = journal(dir,note);
  assert.equal(j.due().seed,2);
  j.add({...row, verdict:'rollback', restored:sample}, state.goal);
  assert.equal(j.status().status,'complete');
  assert.equal(j.rows().length,2);
  assert.equal(j.status().flags,1);
  assert.match(readFileSync(join(dir,'report.md'),'utf8'),/Inspect trial 2/);
  j.halt('Test stop');
  assert.equal(j.due(),null);
});

async function lab(t) {
  const dir = workspace(t);
  const app = await openStudio({dir,port:0});
  t.after(app.close);
  const get = path => fetch(app.url+path);
  const post = (path, body) => fetch(app.url+'/api/'+path, {
    method:'POST', headers:{origin:app.url,'x-apex':'run','content-type':'application/json'},
    body:JSON.stringify(body),
  });
  return { get, post, url:app.url };
}

test('local portal, scheduled releases, correct DOB, PDF and origin checks', async t => {
  const { get, post, url } = await lab(t);
  for (const path of ['/','/student','/console.css','/student.js']) assert.equal((await get(path)).status,200);
  assert.equal((await get('/missing')).status,404);
  assert.equal((await fetch(url+'/api/drill',{method:'POST'})).status,403);
  assert.equal((await post('result',{id:1})).status,400);
  assert.equal((await post('result',{id:'X'.repeat(3000)})).status,413);
  const { samples } = await (await get('/api/academic')).json();
  const s = samples[0];
  assert.equal((await post('result',{...s,dob:'2000-01-01'})).status,404);
  assert.equal((await (await post('result',s)).json()).student.id,s.id);
  const pdf = await post('marksheet',s);
  assert.equal(pdf.headers.get('content-type'),'application/pdf');
  assert.ok((await pdf.text()).startsWith('%PDF'));
  for (const at of [null, new Date(Date.now()+90000).toISOString()]) {
    assert.equal((await post('publication',{at})).status,200);
    assert.equal((await post('result',s)).status,403);
    assert.equal((await post('drill',{scenario:'crash'})).status,400);
  }
  assert.equal((await post('publication',{at:'invalid'})).status,400);
  assert.equal((await post('publication',{at:new Date().toISOString()})).status,200);
  assert.equal((await post('shift',{action:'start'})).status,400);
});

test('a live drill locks mutations and emits an isolated operator report', async t => {
  const {get,post} = await lab(t);
  assert.equal((await post('drill',{scenario:'other'})).status,400);
  assert.equal((await post('drill',{scenario:'surge'})).status,200);
  assert.equal((await post('publication',{at:null})).status,400);
  let state;
  for (let i=0; i<100; i++) {
    await delay(100);
    state = await (await get('/api/status')).json();
    if (!state.busy) break;
  }
  assert.equal(state.last.verdict,'keep');
  assert.equal(state.portal.students,10000);
  assert.equal(state.last.gate,'UNVERIFIED');
  assert.equal(state.shift.count,0);
  assert.match(await (await get('/report')).text(),/Manual exercise/);
  assert.equal((await (await get('/log')).json()).scenario,'surge');
});
