'use strict';

const byId = id => document.getElementById(id);
const fields = byId('fields');
const choices = byId('choices');
const availability = byId('availability');
const registration = byId('registration');
const birthDate = byId('dob');
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
let samples = [];
let releaseAt = 0;
let selected = null;
let checking = false;
let published = false;
let working = false;
let retryAfter = 0;

function message(id, text) {
  const target = byId(id);
  target.textContent = text;
  target.hidden = !text;
}

function setBusy(value) {
  working = value;
  fields.disabled = value || !published;
  byId('lookup').setAttribute('aria-busy', String(value));
  for (const button of choices.children) button.disabled = value;
  byId('back').disabled = value;
  byId('download').disabled = value;
}

async function request(path, credentials) {
  const options = { cache: 'no-store', signal: AbortSignal.timeout(12000), redirect: 'error' };
  if (credentials) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json', 'X-Apex': 'run' };
    options.body = JSON.stringify(credentials);
  }
  const response = await fetch(path, options);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Service unavailable. Please try again.');
  }
  return response;
}

function clearResult() {
  selected = null;
  byId('sheet').hidden = true;
  byId('entry').hidden = false;
  byId('lookup').reset();
  for (const id of ['student','identity','term','total','percent','grade','marks','verdict']) {
    byId(id).replaceChildren();
  }
  message('download-issue', '');
}

function showResult(student, credentials) {
  const { name, id, program, term, total, percent, grade, subjects, passed } = student;
  const verdict = byId('verdict');
  verdict.textContent = passed ? 'Passed' : 'Retake required';
  verdict.dataset.state = passed ? 'good' : 'warning';
  byId('student').textContent = name;
  byId('term').textContent = term;
  byId('identity').textContent = [id, program].join(' · ');
  byId('total').textContent = total + ' / ' + subjects.length * 100;
  byId('percent').textContent = Number(percent).toFixed(2) + '%';
  byId('grade').textContent = grade;
  const marks = byId('marks');
  marks.replaceChildren();
  for (const subject of subjects) {
    const row = marks.insertRow();
    const code = document.createElement('th');
    code.scope = 'row';
    code.textContent = subject.code;
    row.append(code);
    for (const item of [subject.title, subject.marks, subject.grade]) {
      row.insertCell().textContent = item;
    }
  }
  selected = credentials;
  byId('lookup').reset();
  byId('entry').hidden = true;
  byId('sheet').hidden = false;
  window.scrollTo(0, 0);
  byId('student').focus({ preventScroll: true });
}

function explainError(error) {
  if (error.name === 'TimeoutError') return 'The request timed out. Please try again.';
  if (error instanceof TypeError) return 'Cannot reach the portal. Check the connection and try again.';
  return error.message;
}

async function lookup(credentials) {
  if (!published || working) return;
  setBusy(true);
  message('issue', '');
  try {
    const response = await request('/api/result', credentials);
    const { student } = await response.json();
    if (published) showResult(student, credentials);
  } catch (error) {
    message('issue', explainError(error));
    await checkPublication();
  } finally {
    setBusy(false);
  }
}

function displaySamples(list) {
  if (JSON.stringify(list) === JSON.stringify(samples)) return;
  samples = list;
  choices.replaceChildren();
  for (const sample of samples) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = sample.id;
    const date = document.createElement('small');
    date.textContent = sample.dob;
    button.append(date);
    button.setAttribute('aria-label', 'Open sample ' + sample.id + ', birth date ' + sample.dob);
    button.addEventListener('click', () => lookup({ id: sample.id, dob: sample.dob }));
    choices.append(button);
  }
}

function countdown() {
  if (!releaseAt || published) return;
  const now = Date.now();
  const seconds = Math.ceil((releaseAt - now) / 1000);
  if (seconds <= 0) {
    message('countdown', 'Checking release…');
    if (now >= retryAfter) checkPublication().catch(error => console.error('Failed to check publication status:', error));
    return;
  }
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  message('countdown', parts.map(value => String(value).padStart(2, '0')).join(' : '));
}

function renderPublication(info) {
  published = info.published;
  releaseAt = !published && info.at ? Date.parse(info.at) : 0;
  if (!published && selected) clearResult();
  displaySamples(info.samples ?? []);
  availability.dataset.state = published ? 'good' : 'warning';
  if (published) {
    availability.textContent = 'Results published';
  } else {
    availability.textContent = releaseAt ? 'Release scheduled' : 'Results unavailable';
  }
  byId('lookup-title').textContent = published ? 'Student lookup' : 'Publication status';
  byId('lookup').hidden = !published;
  byId('samples').hidden = !published || !samples.length;
  byId('retry').hidden = published;
  byId('countdown').hidden = !releaseAt;
  let schedule = '';
  if (releaseAt) schedule = 'Results are due on ' + dateFormat.format(releaseAt) + ' IST.';
  else if (!published) schedule = 'The examination office has not released these results. This page checks automatically.';
  message('schedule', schedule);
  countdown();
  setBusy(working);
}

async function checkPublication() {
  if (checking) return;
  checking = true;
  byId('retry').disabled = true;
  try {
    const response = await request('/api/academic');
    const info = await response.json();
    retryAfter = Date.now() + 2500;
    renderPublication(info);
  } catch {
    renderPublication({ published: false });
    availability.textContent = 'Portal offline';
    message('schedule', 'The portal is unavailable. We will automatically retry.');
  } finally {
    checking = false;
    byId('retry').disabled = false;
  }
}

async function download() {
  if (!selected || working) return;
  const current = selected;
  setBusy(true);
  message('download-issue', '');
  try {
    const response = await request('/api/marksheet', current);
    const pdf = await response.blob();
    if (!pdf.type.includes('application/pdf')) throw new Error('The PDF is unavailable.');
    if (selected !== current || !published) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(pdf);
    link.download = current.id + '-marksheet.pdf';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  } catch (error) {
    message('download-issue', explainError(error));
    await checkPublication();
  } finally {
    setBusy(false);
  }
}

byId('lookup').addEventListener('submit', event => {
  event.preventDefault();
  lookup({ id: registration.value.toUpperCase(), dob: birthDate.value })
    .catch(() => message('issue', 'Failed to retrieve student results. Please try again.'));
});
byId('retry').addEventListener('click', checkPublication);
byId('download').addEventListener('click', download);
byId('back').addEventListener('click', () => {
  clearResult();
  registration.focus();
});
window.addEventListener('pageshow', checkPublication);
setInterval(countdown, 1000);
setInterval(checkPublication, 10000);
