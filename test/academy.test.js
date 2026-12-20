import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { marksheet, openAcademy, samples, sampleAt } from '../src/academy.js';

function database(t) {
  const folder = mkdtempSync(join(tmpdir(), 'academy-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  return join(folder, 'results.sqlite');
}

function get(academy, i) {
  const { id, dob } = sampleAt(i);
  return academy.lookup(id, dob);
}

test('all 10,000 fixtures match their credentials and have six graded results', t => {
  const academy = openAcademy();
  t.after(() => academy.close());
  assert.deepEqual([0, 1, 2].map(sampleAt), samples);
  for (const bad of [-1, 10000, 3.5]) assert.throws(() => sampleAt(bad), RangeError);
  for (let i = 0; i < 10000; i++) {
    const student = get(academy, i);
    assert.equal(student.id, 'AR26' + String(i + 1).padStart(5, '0'));
    assert.equal(student.subjects.length, 6);
    assert.equal(student.total, student.subjects.reduce((sum, item) => sum + item.marks, 0));
    assert.equal(student.passed, student.subjects.every(s => s.grade !== 'F'));
  }
  const status = academy.health();
  assert.equal(status.ok, true);
  assert.equal(status.lookups, 10000);
  assert.equal(status.students, 10000);
  assert.equal(status.subjects, 6);
  assert.ok(status.meanMs >= 0 && status.lastMs >= 0);
  assert.equal(academy.lookup(samples[0].id, samples[1].dob), null);
  assert.equal(academy.lookup(samples[1].id, samples[0].dob), null);
  assert.equal(academy.lookup(null, null), null);
  assert.equal(academy.lookup(samples[0].id.toLowerCase(), samples[0].dob), null);
});

test('scheduling and withdrawal persist across readers, child processes and restarts', t => {
  const path = database(t);
  const admin = openAcademy(path);
  const reader = openAcademy(path);
  assert.equal(reader.publication().published, true);
  const later = new Date(Date.now() + 60000).toISOString();
  assert.deepEqual(admin.publish(later), { at: later, published: false });
  assert.equal(get(reader, 0), null);
  assert.throws(() => admin.publish('invalid date'), TypeError);
  assert.deepEqual(admin.publish(null), { at: null, published: false });
  reader.close();
  const script = `
    import { openAcademy, samples } from './src/academy.js';
    const db = openAcademy(process.argv[1]);
    const { id, dob } = samples[0];
    console.log(JSON.stringify(db.lookup(id, dob)));
    db.publish(new Date().toISOString());
    db.close();
  `;
  const result = execFileSync(process.execPath, ['--input-type=module', '-e', script, path], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8',
  });
  assert.equal(JSON.parse(result), null);
  assert.equal(get(admin, 0).name, 'Mira Rao');
  admin.close();
  const reopened = openAcademy(path);
  assert.equal(get(reopened, 0).total, 552);
  reopened.close();
});

test('PDF shows passed and failed grades, omits birth dates and has valid offsets', t => {
  const db = openAcademy();
  t.after(() => db.close());
  const mira = get(db, 0);
  assert.equal(mira.percent, 92);
  assert.equal(mira.grade, 'A+');
  const zara = get(db, 2);
  assert.equal(zara.grade, 'F');
  assert.equal(zara.passed, false);
  for (const student of [mira, zara]) {
    const pdf = marksheet(student);
    assert.ok(Buffer.isBuffer(pdf));
    assert.deepEqual(pdf, marksheet(student));
    const text = pdf.toString('latin1');
    assert.ok(text.startsWith('%PDF-1.4'));
    assert.ok(text.endsWith('%%EOF\n'));
    assert.ok(text.includes(student.id));
    assert.ok(!text.includes(student.dob));
    assert.ok(text.includes(student.passed ? '(Pass)' : '(Retake)'));
    for (const subject of student.subjects) assert.ok(text.includes(subject.title));
    const offset = Number(text.split('startxref\n')[1].split('\n')[0]);
    assert.equal(text.slice(offset, offset + 4), 'xref');
    const xref = text.slice(offset).split('\n');
    for (let i = 1; i <= 7; i++) {
      const start = Number(xref[2 + i].slice(0, 10));
      assert.ok(text.startsWith(i + ' 0 obj', start));
    }
  }
});
