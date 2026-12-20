'use strict';

const el = id => document.getElementById(id);
const all = selector => document.querySelectorAll(selector);
const text = (id, value) => { el(id).textContent = value; };
const format = (value, digits = 0) => Number.isFinite(value)
  ? value.toLocaleString('en-US', { maximumFractionDigits: digits }) : '—';
const time = date => new Date(date).toLocaleTimeString([], { hour12: false });
const dateTime = date => new Date(date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const duration = seconds => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60]
  .map(n => String(n).padStart(2, '0')).join(':');
const titles = { overview: 'Operations overview', recovery: 'Recovery lab', admin: 'Administration' };
const scenarios = { surge: 'Traffic surge', crash: 'Service crash', slow: 'Slow database', rollback: 'Failed fix' };
const shifts = { idle: 'Start six-hour shift', paused: 'Resume shift', running: 'Pause shift', complete: 'Shift completed', halted: 'Shift halted' };
const metrics = {
  cpu: { title: 'CPU', unit: '%', color: '#008675' },
  ram: { title: 'RAM', unit: '%', color: '#e47752' },
  p95: { title: 'Latency p95', unit: ' ms', color: '#008675' },
  rps: { title: 'Request rate', unit: ' req/s', color: '#008675' },
};
const ui = { data: null, page: 'overview', series: 'host', scenario: 'surge', pending: false, online: false };
let toastTimer;
let lastFetch = 0;

function part(name, parent, value = '', style = '') {
  const node = document.createElement(name);
  node.textContent = value;
  node.className = style;
  parent.append(node);
  return node;
}

function notify(message, error = false) {
  const toast = el('toast');
  toast.hidden = false;
  toast.className = error ? 'bad' : '';
  toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 8500 : 3600);
}

function navigate() {
  const page = location.hash.slice(1);
  ui.page = Object.hasOwn(titles, page) ? page : 'overview';
  el('workspace').dataset.page = ui.page;
  text('title', titles[ui.page]);
  document.title = titles[ui.page] + ' · ApexRelRec';
  for (const link of all('nav a')) {
    if (link.hash === '#' + ui.page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  window.scrollTo(0,0);
  if (ui.data) graph();
}

function tag(id, message, style) {
  text(id, message);
  el(id).className = 'tag ' + style;
}

function tone(status) {
  const s = String(status).toLowerCase();
  if (['pass','passed','ready','ok','clean','active','healthy','complete','running','verified','restored','keep'].includes(s)) return 'good';
  if (['blocked','failed','fail','error','halted','rollback','offline'].includes(s)) return 'bad';
  return '';
}

function lines(id, rows) {
  const list = el(id);
  list.replaceChildren();
  for (const [name, value] of rows) {
    const row = part('div', list);
    part('dt', row, name);
    part('dd', row, value || '—', tone(value));
  }
}

function overview({ portal: p, uptime, memoryMB }) {
  text('rps', format(p.rps, 1));
  text('requests', format(p.requests) + ' total requests');
  text('p95', format(p.p95));
  text('dbTime', format(p.dbMs, 2) + ' ms database read');
  text('active', format(p.active));
  text('queue', format(p.queued) + ' waiting in queue');
  text('errors', format(p.errors));
  text('errorRate', p.requests ? format(100 * p.errors / p.requests, 2) + '% error rate' : 'No traffic yet');
  text('uptime', 'Uptime ' + duration(uptime));
  text('memory', 'Process ' + format(memoryMB) + ' MB');
  text('online', p.online ? 'Online' : 'Offline');
  el('online').className = p.online ? 'good' : 'bad';
  text('database', p.dbOk ? format(p.students) + ' records' : 'Unavailable');
  el('database').className = p.dbOk ? '' : 'bad';
  text('workers', format(p.workers) + (p.workers === 1 ? ' worker' : ' workers'));
  text('restarts', format(p.restarts));
}

function progressNote(shift) {
  if (shift.reason) return shift.reason;
  if (shift.status === 'running') {
    const seconds = Math.max(0, Math.ceil((shift.nextMs - shift.activeMs) / 1000));
    if (seconds && seconds <= 60) return 'Next rehearsal in ' + seconds + 's';
    return 'Rehearsal in progress';
  }
  return '';
}

function shiftPanel({ shift, baseline, last, publication, quality, live }) {
  const fraction = Math.min(1, shift.activeMs / (shift.goal || 21600000));
  tag('shiftState', shift.status, tone(shift.status));
  const percent = shift.status === 'complete' ? 100 : Math.floor(fraction * 1000) / 10;
  text('percent', percent + '%');
  el('arc').setAttribute('stroke-dasharray', (fraction * 100) + ' 100');
  el('arc').style.visibility = fraction ? 'visible' : 'hidden';
  text('elapsed', duration(shift.activeMs / 1000));
  text('counts', format(shift.count) + ' trials · ' + format(shift.flags) + ' flags');
  const note = live === false ? 'For timed shifts, start the Tirion operator with npm run studio.' : progressNote(shift);
  el('shiftNote').hidden = !note;
  text('shiftNote', note);
  text('reportLink', shift.count ? 'Shift report' : 'Drill report');
  text('logLink', shift.count ? 'Run log' : 'Drill log');
  text('shiftButton', shifts[shift.status] || shift.status);
  el('downloads').hidden = !shift.count && !last;
  text('baseline', 'Practice baseline · ' + format(baseline.count) + ' trials · ' + duration(baseline.activeMs / 1000));
  const ready = [quality.audit, quality.tests, quality.sonar].every(status => tone(status) === 'good');
  el('prereq').hidden = live === false || !['idle','paused'].includes(shift.status) || (ready && publication.published);
  text('prereq', publication.published ? 'Review quality checks →' : 'Publish results to enable the shift →');
}

function activity({ events, agents, model, last }) {
  const filter = el('filter').value;
  const timeline = el('timeline');
  const filtered = events.filter(e => filter === 'all' || (filter === 'issues' ? ['warn','error'].includes(e.level) : e.level === 'ok'));
  timeline.replaceChildren();
  for (const event of filtered) {
    const row = part('li', timeline);
    part('time', row, time(event.at)).dateTime = event.at;
    part('i', row, '', 'dot ' + event.level).title = event.level;
    const detail = part('div', row);
    part('b', detail, event.agent);
    part('span', detail, event.message);
  }
  if (!filtered.length) part('small', timeline, 'No events in this view.');
  el('agents').replaceChildren();
  for (const agent of agents) {
    const item = part('div', el('agents'), '', 'agent');
    const title = part('div', item, agent.name, 'agent-title');
    part('span', title, agent.status, 'tag ' + tone(agent.status));
    part('small', item, agent.detail);
  }
  lines('gate', [['Last proposal', last?.proposal], ['Quality gate', last?.gate]]);
  text('model', model);
}

function compareStages(stages) {
  const top = Math.max(...stages.map(m => m.p95 ?? 0), 1);
  el('compare').replaceChildren();
  text('trialHead', stages.length > 2 ? 'Trial' : 'After');
  el('restoredHead').hidden = stages.length < 3;
  const names = ['Before', el('trialHead').textContent, 'Restored'];
  for (const [index,m] of stages.entries()) {
    const row = part('div', el('compare'), names[index]);
    const bar = part('span', row);
    const fill = part('i', bar);
    fill.style.width = (100 * m.p95 / top) + '%';
    if (stages.length === 3 && index === 1) fill.style.background = '#b63f2a';
    part('b', row, m.offline ? 'Offline' : format(m.p95) + ' ms');
  }
}

function outcome(last) {
  if (!last) return;
  el('verdict').hidden = false;
  tag('verdict', last.verdict, tone(last.verdict));
  text('outcome', scenarios[last.scenario] + ' · ' + dateTime(last.at));
  el('outcomeData').hidden = false;
  const stages = [last.before, last.after];
  if (last.restored) stages.push(last.restored);
  compareStages(stages);
  el('measurements').replaceChildren();
  for (const [key, title] of [['throughput','Lookups/s'],['errors','Errors'],['incorrect','Mismatches']]) {
    const row = el('measurements').insertRow();
    row.insertCell().textContent = title;
    for (const m of stages) row.insertCell().textContent = format(m[key], 1);
  }
  text('diagnosis', last.diagnosis);
  lines('proposal', [['Proposal', last.proposal], ['Quality gate', last.gate]]);
}

function publicationPanel({ publication: pub, quality: q }) {
  let state = 'Withdrawn';
  let message = 'Results are hidden from students.';
  if (pub.at) {
    state = pub.published ? 'Published' : 'Scheduled';
    message = (pub.published ? 'Students have had access since ' : 'Results will open on ') + dateTime(pub.at) + '.';
  }
  tag('visibility', state, pub.published ? 'good' : '');
  text('publication', message);
  text('withdraw', pub.published ? 'Withdraw results' : 'Cancel release');
  tag('checksState', q.running ? 'Running' : 'NightWatch', q.running ? 'good' : '');
  const checks = [['Regression tests', q.tests], ['Dependency audit', q.audit], ['SonarQube gate', q.sonar]];
  if (Number.isFinite(q.issues)) checks.push(['Open SonarQube issues', format(q.issues)]);
  lines('checks', checks);
  text('lastCheck', q.at ? dateTime(q.at) : 'No run recorded');
  text('qualityButton', q.running ? 'Checking…' : 'Run checks');
}

function controls() {
  const { busy, shift, publication, quality, phase } = ui.data;
  const waiting = ui.pending || !ui.online;
  const locked = shift.status === 'running';
  const blocked = waiting || locked || busy || quality.running;
  el('lock').hidden = !locked;
  text('lock', 'The shift owns this service. For a separate demonstration, run npm run demo in the project directory.');
  el('publish').disabled = blocked || publication.published;
  el('withdraw').disabled = blocked || !publication.at;
  el('scheduleButton').disabled = blocked;
  el('date').disabled = blocked;
  el('qualityButton').disabled = blocked;
  el('drillButton').disabled = blocked || !publication.published;
  text('labLink', locked ? 'View drills' : 'Run a drill');
  el('shiftButton').disabled = ui.data.live === false || waiting || !['idle','running','paused'].includes(shift.status) ||
    (!locked && (busy || !publication.published || quality.running));
  text('phase', !publication.published ? 'Publish results in Administration first.' : phase || 'Ready for a drill');
  if (quality.running) text('phase', 'Waiting for quality checks…');
  if (locked && !busy) text('phase', 'Monitored shift active');
  text('adminNote', busy || quality.running ? 'Publication controls unlock when the operator is free.' : 'Scheduling a future release hides published results until then.');
  for (const b of all('[data-drill]')) b.disabled = blocked;
}

function render(data) {
  overview(data);
  shiftPanel(data);
  activity(data);
  publicationPanel(data);
  outcome(data.last);
  text('updated', 'Updated ' + time(data.now));
  graph();
}

async function refresh() {
  const ticket = ++lastFetch;
  try {
    const response = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('Status unavailable');
    const next = await response.json();
    if (ticket !== lastFetch) return;
    next.live ??= next.model !== 'Omega · local policy';
    ui.data = next;
    render(next);
    ui.online = true;
    text('connection','Live');
    el('connection').className = 'connection ready';
    el('warning').hidden = true;
  } catch {
    if (ticket !== lastFetch) return;
    ui.online = false;
    text('connection','Disconnected');
    el('connection').className = 'connection offline';
    text('warning', 'Live status unavailable. Displayed values may be stale. Retrying automatically.');
    el('warning').hidden = false;
  }
  if (ui.data) controls();
}

async function send(route, fields, message) {
  if (!ui.online || ui.pending) return;
  ui.pending = true;
  controls();
  try {
    const response = await fetch('/api/' + route, {
      method: 'POST', headers: { 'X-Apex': 'run', 'Content-Type': 'application/json' },
      body: JSON.stringify(fields), signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || 'Action rejected');
    notify(message);
  } catch (error) {
    notify(error.message, true);
  } finally {
    ui.pending = false;
    await refresh();
  }
}

function confirmAction(title, body, submit, action) {
  const dialog = el('confirm');
  text('confirmTitle', title);
  text('confirmBody', body);
  text('confirmAction', submit);
  dialog.returnValue = 'cancel';
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'yes') action();
  }, { once:true });
  dialog.showModal();
}

function changeShift() {
  const state = ui.data.shift.status;
  if (state === 'running') return send('shift', {action:'pause'}, 'Pause requested');
  if (state === 'paused') return send('shift', {action:'resume'}, 'Resume requested');
  return confirmAction('Start the six-hour shift?',
    'Leave the operator server running and the computer awake. Drills and release controls will be reserved for the shift.',
    'Start shift', () => send('shift', {action:'start'}, 'Shift requested'));
}

function schedule(event) {
  event.preventDefault();
  const date = new Date(el('date').value);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) return notify('Select a future time.', true);
  confirmAction('Schedule the release?', 'Results will remain hidden until ' + dateTime(date) + '.',
    'Schedule', () => send('publication', {at:date.toISOString()}, 'Release scheduled'));
}

function setupControls() {
  el('filter').onchange = () => { if (ui.data) activity(ui.data); };
  el('shiftButton').onclick = changeShift;
  el('schedule').onsubmit = schedule;
  el('publish').onclick = () => send('publication', { at:new Date().toISOString() }, 'Results published');
  el('withdraw').onclick = () => confirmAction('Hide student results?', 'Any scheduled release will also be cancelled.',
    'Hide results', () => send('publication', { at:null }, 'Results hidden'));
  el('qualityButton').onclick = () => send('quality', {}, 'Quality checks started');
  el('drillButton').onclick = () => send('drill', {scenario:ui.scenario}, 'Drill requested');
  for (const button of all('[data-drill]')) button.onclick = () => {
    ui.scenario = button.dataset.drill;
    for (const b of all('[data-drill]')) b.setAttribute('aria-pressed', String(b === button));
  };
}

function svg(name, attrs, parent = el('chart')) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val);
  parent.append(node);
  return node;
}

function tracks() {
  return ui.series === 'host' ? ['cpu','ram'] : [ui.series];
}

function axes(points, area) {
  const { left, bottom, top, right, max } = area;
  const unit = metrics[tracks()[0]].unit;
  for (let i = 0; i <= 4; i++) {
    const y = bottom - i * (bottom - top) / 4;
    svg('line', { x1:left, x2:right, y1:y, y2:y, stroke:'#e4eaec', 'stroke-width':1, 'stroke-dasharray':i ? '4 3' : 'none' });
    svg('text', { x:left - 10, y:y + 4, 'text-anchor':'end' }).textContent = format(max * i / 4, 1) + (unit === '%' ? '%' : '');
  }
  const labels = Math.min(points.length, Math.floor((right - left) / 91) + 1);
  for (let i = 0; i < labels; i++) {
    const at = Math.round(i * (points.length - 1) / Math.max(1, labels-1));
    const anchor = i === 0 ? 'start' : 'middle';
    svg('text', { x:area.x(at), y:bottom+20, 'text-anchor':i === labels-1 ? 'end' : anchor }).textContent = time(points[at].at);
  }
}

function curve(key, points, area) {
  const { color, title, unit } = metrics[key];
  const { x, y, bottom, left, right } = area;
  const list = points.map((row,i) => x(i) + ',' + y(row[key])).join(' ');
  const gradient = svg('linearGradient', { id:key + 'Fill', x1:0, y1:0, x2:0, y2:1 }, svg('defs', {}));
  svg('stop', { offset:0, 'stop-color':color, 'stop-opacity':0.16 }, gradient);
  svg('stop', { offset:1, 'stop-color':color, 'stop-opacity':0.01 }, gradient);
  const latest = points.at(-1)[key];
  if (points.length > 1) {
    svg('polygon', { points:left+','+bottom+' '+list+' '+right+','+bottom, fill:'url(#'+key+'Fill)' });
    svg('polyline', { points:list, stroke:color, 'stroke-width':2, 'stroke-linejoin':'round' });
  }
  svg('circle', { cx:right, cy:y(latest), r:4, fill:color, stroke:'white', 'stroke-width':1.5 });
  const label = part('span', el('legend'));
  part('i', label).style.background = color;
  part('span', label, title);
  part('b', label, format(latest, 1) + unit);
}

function showHint(area, points, event) {
  const hint = el('hint');
  const px = event.clientX - el('plot').getBoundingClientRect().left;
  const ratio = Math.min(1, Math.max(0, (px - area.left) / (area.right - area.left)));
  const row = points[Math.round(ratio * (points.length - 1))];
  hint.hidden = false;
  hint.textContent = [time(row.at), ...tracks().map(key => metrics[key].title + '  ' + format(row[key], 1) + metrics[key].unit)].join('\n');
  hint.style.left = Math.max(0, Math.min(area.right - hint.offsetWidth, px + 12)) + 'px';
  hint.style.top = '8px';
}

function graph() {
  if (ui.page !== 'overview' || !ui.data) return;
  const plot = el('plot');
  const points = ui.data.history.slice(-120);
  el('legend').replaceChildren();
  el('chart').replaceChildren();
  el('hint').hidden = true;
  if (!points.length) {
    plot.onpointermove = null;
    part('span', el('legend'), 'Waiting for first sample…');
    return;
  }
  const peak = Math.max(...points.map(p => p[ui.series] || 0));
  const max = ui.series === 'host' ? 100 : Math.max(4, Math.ceil(peak / 4) * 4);
  const left = 46, right = plot.clientWidth - 8, top = 13, bottom = plot.clientHeight - 32;
  const area = { left, right, bottom, top, max,
    x: i => points.length === 1 ? right : left + i * (right - left) / (points.length - 1),
    y: value => bottom - (value ?? 0) * (bottom - top) / max,
  };
  axes(points, area);
  for (const key of tracks()) curve(key, points, area);
  el('chart').setAttribute('aria-label', el('legend').textContent + ' · recent samples');
  plot.onpointermove = event => showHint(area, points, event);
}

for (const button of all('[data-chart]')) button.onclick = () => {
  ui.series = button.dataset.chart;
  for (const b of all('[data-chart]')) b.setAttribute('aria-pressed', String(b === button));
  graph();
};
el('plot').onpointerleave = () => { el('hint').hidden = true; };
new ResizeObserver(graph).observe(el('plot'));
window.addEventListener('hashchange', navigate);
setupControls();
navigate();
async function poll() {
  await refresh();
  setTimeout(poll, 2000);
}
poll().catch(() => text('connection', 'Refresh failed'));
