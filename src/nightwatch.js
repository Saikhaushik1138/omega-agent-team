import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { replaceFile } from './store.js';

const exec = promisify(execFile);
const local = 'http://127.0.0.1:9000';
const project = 'omega-agent-team';
const read = path => readFileSync(path, 'utf8').trim();
const safeEnv = () => ({ HOME: homedir(), PATH: process.env.PATH });

export function revision() {
  const hash = createHash('sha256');
  const paths = ['package.json','package-lock.json','eslint.config.js','sonar-project.properties'];
  for (const root of ['src','test']) {
    for (const file of readdirSync(root,{ recursive: true, withFileTypes: true })) {
      if (file.isFile()) paths.push(join(file.parentPath, file.name));
    }
  }
  for (const file of paths.sort((a, b) => a.localeCompare(b, 'en'))) hash.update(file).update(readFileSync(file));
  return hash.digest('hex');
}

function token() {
  const path = join(homedir(), '.config/nightshift/scan-token');
  return process.env.SONAR_TOKEN || (existsSync(path) ? read(path) : '');
}

async function api(path) {
  const response = await fetch(local + '/api/' + path, {
    redirect: 'error', signal: AbortSignal.timeout(4000), headers: { Authorization: 'Bearer ' + token() },
  });
  if (!response.ok) throw new Error('Local SonarQube unavailable');
  return response.json();
}

export async function sonarStatus() {
  const { projectStatus } = await api('qualitygates/project_status?projectKey=' + project);
  const { total } = await api('issues/search?componentKeys=' + project + '&resolved=false&ps=1');
  return { sonar: projectStatus.status === 'OK' ? 'PASSED' : 'FAILED', issues: total };
}

export function gateOf(result, digest) {
  if (result.running || [result.audit,result.tests,result.sonar].includes('FAILED')) return 'BLOCKED';
  const age = Date.now() - Date.parse(result.at);
  if (result.digest !== digest || !Number.isFinite(age) || age < 0 || age > 12 * 3600000) return 'UNVERIFIED';
  return [result.audit,result.tests,result.sonar].every(s => s === 'PASSED') ? 'PASSED' : 'UNVERIFIED';
}

export function watcher(dir, notify) {
  const file = join(dir,'quality.json');
  const record = existsSync(file) ? JSON.parse(read(file)) : { tests: 'Pending', audit: 'Pending', sonar: 'Pending', at: null };
  const log = join(dir,'quality.log');
  let running = false;

  async function command(name, args, env = {}) {
    const options = { timeout: 240000, maxBuffer: 4000000, env: { ...safeEnv(), ...env } };
    try {
      const { stdout } = await exec(name, args, options);
      appendFileSync(log, stdout, { mode: 0o600 });
      return 'PASSED';
    } catch (error) {
      appendFileSync(log, error.stdout || 'Command failed\n', { mode: 0o600 });
      return 'FAILED';
    }
  }
  async function scan() {
    if (!token()) return 'Pending';
    const java = join(homedir(),'.local/share/nightshift/java/bin/java');
    const flags = ['-Dsonar.working.directory=' + join(dir,'analysis')];
    if (existsSync(java)) flags.push('-Dsonar.scanner.javaExePath=' + java);
    const code = await command('./node_modules/.bin/sonar-scanner-npm', flags, { SONAR_HOST_URL: local, SONAR_TOKEN: token() });
    if (code !== 'PASSED') return code;
    const live = await sonarStatus();
    record.issues = live.issues;
    return live.sonar;
  }
  async function run() {
    if (running) throw new Error('Checks already in progress');
    running = true;
    const digest = revision();
    notify('info','NightWatch','Checking dependencies, regression tests and source quality.');
    try {
      record.tests = await command('npm',['run','check']);
      record.audit = await command('npm',['audit','--audit-level=high']);
      record.sonar = record.tests === 'PASSED' ? await scan() : 'Pending';
    } catch {
      record.sonar = 'FAILED';
    } finally {
      running = false;
      Object.assign(record, { digest, at: new Date().toISOString() });
      replaceFile(file, JSON.stringify(record));
      const verdict = gateOf(record,revision());
      notify(verdict === 'PASSED' ? 'ok' : 'warn','NightWatch','Local release checks: ' + verdict);
    }
  }
  async function gate() {
    const result = gateOf({ ...record, running },revision());
    if (result !== 'PASSED') return result;
    try {
      const live = await sonarStatus();
      record.issues = live.issues;
      return live.sonar === 'PASSED' ? 'PASSED' : 'BLOCKED';
    } catch {
      return 'BLOCKED';
    }
  }
  return { run, gate, status: () => ({ ...record, running }) };
}

export async function askTirion(kind, metrics, gate) {
  const prompt = [
    'You are the coding worker for the ApexRelRec isolated SQLite release drill. No tools, no file access.',
    'Generate a JSON configuration patch only. Keys workers (1 or 4), delayMs (0 or 85), restart (boolean).',
    'Choose the smallest safe repair. For a queue increase to four workers. For database delay remove injected delay.',
    'For a crash restart only the owned worker. Use four workers and zero delay in the healthy state.',
    'Do not request restart unless crashed. No markdown. Measured symptom: ' + kind,
    'Local SonarQube gate ' + gate + '. Measurements: ' + JSON.stringify(metrics),
  ].join('\n');
  const { stdout } = await exec('tirion', ['--prompt-permission-mode','fail-on-ask','--prompt',prompt],
    { env: safeEnv(), timeout: 75000, maxBuffer: 32768 });
  return JSON.parse(stdout.trim());
}

export function validatePatch(kind, patch) {
  if (!['queue','database','crash'].includes(kind) || patch?.workers !== 4 || patch.delayMs !== 0 || patch.restart !== (kind === 'crash') ||
    Object.keys(patch).length !== 3) throw new Error('Rejected configuration from coding worker');
  return { workers: 4, delayMs: 0, restart: patch.restart };
}

export function proposals(dir, live, request = askTirion) {
  const file = join(dir, 'proposals.json');
  const cache = existsSync(file) ? JSON.parse(read(file)) : {};
  return async (kind, metrics, gate) => {
    if (gate === 'BLOCKED') throw new Error('Quality gate blocked a change');
    const fallback = { workers: 4, delayMs: 0, restart: kind === 'crash' };
    if (!live || gate !== 'PASSED') return { patch: fallback, via: 'Sandbox policy' };
    const key = revision() + '-' + kind;
    if (cache[key]) return { patch: validatePatch(kind, cache[key]), via: 'Tirion cached' };
    const patch = validatePatch(kind, await request(kind, metrics, gate));
    cache[key] = patch;
    replaceFile(file, JSON.stringify(cache));
    return { patch, via: 'Tirion' };
  };
}

export async function findings() {
  const { issues } = await api('issues/search?componentKeys=' + project + '&resolved=false&ps=25');
  const allowed = new Map();
  for (const file of readdirSync('src',{recursive:true,withFileTypes:true})) {
    if (file.isFile()) {
      const path = join(file.parentPath, file.name);
      allowed.set(project + ':' + path.replaceAll('\\','/'),path);
    }
  }
  return issues.filter(i => allowed.has(i.component) && i.line > 0).map(i => {
    const file = allowed.get(i.component);
    return { file, row:i.line, rule:i.rule, issue:i.message, source:readFileSync(file,'utf8').split('\n')[i.line-1] };
  });
}
