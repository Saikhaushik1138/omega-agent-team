import { DatabaseSync } from 'node:sqlite';

// A worker opens one of these fixed files in the directory selected by its supervisor.
export const deskDatabases = Object.freeze({
  studio: 'academy.sqlite',
  proof: 'records.sqlite',
  desk: 'desk.sqlite',
  incident: 'results.sqlite',
});

export const samples = [
  { id: 'AR2600001', dob: '2005-03-14' },
  { id: 'AR2600002', dob: '2004-11-08' },
  { id: 'AR2600003', dob: '2005-06-22' },
];

const cohort = 10000;
const courses = [
  ['CS241', 'Design and Analysis of Algorithms'],
  ['CS242', 'Database Management Systems'],
  ['CS243', 'Computer Networks'],
  ['CS244', 'Operating Systems'],
  ['MA241', 'Probability and Statistics'],
  ['CS245', 'Software Engineering Laboratory'],
];
const passMark = 40;
const cutoffs = [[90, 'A+'], [80, 'A'], [70, 'B'], [60, 'C'], [50, 'D'], [passMark, 'E'], [0, 'F']];
const gradeFor = score => cutoffs.find(([min]) => score >= min)[1];

const examples = [
  ['Mira Rao', [95, 91, 88, 94, 86, 98]],
  ['Dev Iyer', [74, 85, 56, 88, 67, 93]],
  ['Zara Sen', [79, 38, 84, 71, 64, 89]],
];
const firstNames = ['Anil', 'Anya', 'Noor', 'Vikram', 'Diya', 'Kabir', 'Tara', 'Ayan', 'Tanvi', 'Jai', 'Meera'];
const surnames = ['Jain', 'Verma', 'Shah', 'Roy', 'Nair', 'Das', 'Thomas', 'Khan', 'Patel', 'Gill', 'Rao', 'Gupta', 'Singh'];

function fixture(index) {
  if (index < examples.length) {
    const [name, scores] = examples[index];
    return { ...samples[index], name, scores };
  }
  const id = 'AR26' + String(index + 1).padStart(5, '0');
  const name = firstNames[index % firstNames.length] + ' ' + surnames[index % surnames.length];
  const dob = new Date(Date.UTC(2004, 0, 1 + (index * 37) % 731)).toISOString().slice(0, 10);
  const scores = courses.map((_, i) => 34 + (index * (11 + 2 * i) + i * 23) % 67);
  return { id, name, dob, scores };
}

export function sampleAt(index) {
  if (!Number.isInteger(index) || index < 0 || index >= cohort) throw new RangeError('Unknown student index.');
  const { id, dob } = fixture(index);
  return { id, dob };
}

function initialize(db) {
  db.exec(`
    PRAGMA busy_timeout=3000;
    PRAGMA journal_mode=WAL;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, dob TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS marks (
      student TEXT REFERENCES students(id), course INTEGER NOT NULL,
      score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100),
      PRIMARY KEY(student, course)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS publication (
      id INTEGER PRIMARY KEY CHECK(id = 1), at TEXT
    ) STRICT;
  `);
  if (!db.prepare('SELECT 1 FROM publication WHERE id = 1').get()) {
    const student = db.prepare('INSERT INTO students VALUES (?, ?, ?)');
    const mark = db.prepare('INSERT INTO marks VALUES (?, ?, ?)');
    for (let i = 0; i < cohort; i++) {
      const { id, name, dob, scores } = fixture(i);
      student.run(id, name, dob);
      scores.forEach((score, course) => mark.run(id, course, score));
    }
    db.prepare('INSERT INTO publication VALUES (1, ?)').run(new Date().toISOString());
  }
  db.exec('COMMIT');
}

function transcript(id, dob, rows) {
  if (rows.length !== courses.length || !rows.every((row, i) => row.course === i)) return null;
  const subjects = rows.map(({ course, score: marks }) => {
    const [code, title] = courses[course];
    return { code, title, marks, grade: gradeFor(marks) };
  });
  const total = subjects.reduce((sum, item) => sum + item.marks, 0);
  const percent = Number((total / subjects.length).toFixed(2));
  const passed = subjects.every(item => item.marks >= passMark);
  return {
    id, dob, name: rows[0].name, program: 'B.Tech. Computer Science', term: 'Semester IV · December 2026',
    subjects, total, percent, passed, grade: passed ? gradeFor(percent) : 'F',
  };
}

export function openAcademy(path = ':memory:') {
  const db = new DatabaseSync(path);
  try {
    initialize(db);
    return prepareAcademy(db);
  } catch (err) {
    db.close();
    throw err;
  }
}

function prepareAcademy(db) {
  const results = db.prepare(`
    SELECT s.name, m.course, m.score FROM students s
      JOIN marks m ON s.id = m.student
      JOIN publication p ON p.id = 1
    WHERE s.id = ? AND s.dob = ? AND p.at <= ?
    ORDER BY m.course
  `);
  const release = db.prepare('SELECT at FROM publication WHERE id = 1');
  const update = db.prepare('UPDATE publication SET at = ? WHERE id = 1');
  const count = db.prepare('SELECT (SELECT count(*) FROM students) students, (SELECT count(*) FROM marks) marks');
  let lookups = 0, lastMs = 0, totalMs = 0;

  function publication() {
    const { at } = release.get();
    return { at, published: at !== null && Date.parse(at) <= Date.now() };
  }
  function publish(at) {
    if (at !== null && (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) ||
      new Date(at).toISOString() !== at)) throw new TypeError('Expected a UTC ISO timestamp or null.');
    update.run(at);
    return publication();
  }
  function lookup(id, dob) {
    if (typeof id !== 'string' || typeof dob !== 'string' || id.length !== 9 || dob.length !== 10) return null;
    const start = performance.now();
    const rows = results.all(id, dob, new Date().toISOString());
    lastMs = performance.now() - start;
    totalMs += lastMs;
    lookups++;
    return transcript(id, dob, rows);
  }
  function health() {
    const { students, marks } = count.get();
    const subjects = courses.length;
    const ok = students === cohort && marks === cohort * subjects;
    return { ok, students, subjects, lookups, lastMs, meanMs: lookups ? totalMs / lookups : 0 };
  }
  return { lookup, publication, publish, health, close: () => db.close() };
}

// One A4 page with standard PDF fonts. All offsets are byte offsets in Latin-1.
function assemblePage(stream) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R ' +
      '/Resources << /Font << /R 5 0 R /B 6 0 R /S 7 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ...['Helvetica', 'Helvetica-Bold', 'Times-Bold'].map(font =>
      `<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`),
  ];
  let doc = '%PDF-1.4\n%âãÏÓ\n';
  const indexes = ['0000000000 65535 f '];
  objects.forEach((obj, i) => {
    indexes.push(String(doc.length).padStart(10, '0') + ' 00000 n ');
    doc += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const offset = doc.length;
  const trailer = `trailer\n<< /Size ${indexes.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  return Buffer.from(doc + `xref\n0 ${indexes.length}\n${indexes.join('\n')}\n` + trailer, 'latin1');
}

const navy = '.047 .137 .275', blue = '.137 .298 .824', gold = '.835 .698 .443';
const white = '1 1 1', muted = '.29 .36 .46', line = '.84 .87 .92', pale = '.953 .966 .995';
function canvas() {
  const commands = [];
  function box(x, top, w, h, color) {
    commands.push(`${color} rg ${x} ${842 - top - h} ${w} ${h} re f`);
  }
  function text(x, top, value, size = 11, font = 'R', color = navy) {
    const literal = String(value).replace(/[^ -~·]/gu, '?').replace(/[()\\]/gu, '\\$&');
    commands.push(`BT /${font} ${size} Tf ${color} rg ${x} ${842 - top} Td (${literal}) Tj ET`);
  }
  function crest() {
    commands.push('q 1 0 0 1 43 757 cm', gold + ' RG 1.5 w',
      '0 43 m 40 43 l 40 21 l 40 11 30 3 20 0 c 10 3 0 11 0 21 c h S',
      '6 25 m 13 43 27 43 34 25 c S 5 25 m 35 25 l S 12 25 m 12 33 l S 28 25 m 28 33 l S',
      '20 25 m 20 37 l S 20 10 m 20 18 l 9 21 l 9 13 l 20 10 l 31 13 l 31 21 l 20 18 l S Q');
  }
  return { box, text, crest, render: () => assemblePage(commands.join('\n')) };
}

function heading({ box, text, crest }, student) {
  box(0, 0, 595, 117, navy);
  box(0, 117, 595, 3, gold);
  crest();
  text(96, 62, 'Northbridge', 25, 'S', white);
  text(97, 79, 'INSTITUTE OF TECHNOLOGY', 9, 'B', gold);
  text(388, 56, 'OFFICE OF EXAMINATIONS', 9, 'B', white);
  text(388, 76, 'SYNTHETIC RECORD', 9, 'B', gold);
  text(43, 170, 'Statement of marks', 27, 'S');
  text(377, 168, student.term, 12, 'B', blue);
  box(43, 189, 509, 1, line);
  const fields = [['STUDENT', student.name], ['REGISTRATION NO.', student.id], ['PROGRAMME', student.program]];
  fields.forEach(([label, value], i) => {
    const x = [43, 205, 371][i];
    text(x, 215, label, 9, 'B', muted);
    text(x, 237, value, 12, 'B');
  });
}

function coursesTable({ box, text }, subjects) {
  box(43, 264, 509, 33, navy);
  ['CODE', 'SUBJECT', 'MARKS / 100', 'GRADE'].forEach((label, i) => {
    text([56, 119, 397, 492][i], 285, label, 9, 'B', white);
  });
  subjects.forEach(({ code, title, marks, grade }, i) => {
    const top = 297 + i * 39;
    if (i % 2) box(43, top, 509, 39, pale);
    text(56, top + 24, code, 10, 'B', muted);
    text(119, top + 24, title);
    text(415, top + 24, marks, 11, 'B');
    text(503, top + 24, grade, 11, 'B', marks >= passMark ? blue : '.69 .16 .13');
  });
  box(43, 531, 509, 1, line);
}

export function marksheet(student) {
  const page = canvas();
  heading(page, student);
  coursesTable(page, student.subjects);
  const { text, box } = page;
  box(43, 555, 509, 76, pale);
  box(43, 555, 4, 76, blue);
  const values = [student.total + ' / 600', student.percent.toFixed(2) + '%', student.grade, student.passed ? 'Pass' : 'Retake'];
  ['TOTAL', 'PERCENTAGE', 'GRADE', 'RESULT'].forEach((label, i) => {
    const x = [62, 195, 338, 445][i];
    text(x, 580, label, 9, 'B', muted);
    text(x, 610, values[i], 18, 'B');
  });
  text(43, 674, 'Grading scale', 12, 'B');
  text(43, 695, 'A+ 90-100     A 80-89     B 70-79     C 60-69     D 50-59     E 40-49     F below 40', 10, 'R', muted);
  text(43, 715, 'A pass requires at least 40 marks in every subject. A failed subject gives an overall F.', 10, 'R', muted);
  box(43, 762, 509, 1, line);
  text(43, 788, 'ApexRelRec demonstration · Fictional results with no academic validity.', 10, 'B', navy);
  text(500, 788, '1 / 1', 10, 'B', muted);
  return page.render();
}
