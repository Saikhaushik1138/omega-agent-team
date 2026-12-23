import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import v8toIstanbul from 'v8-to-istanbul';
import coverageLib from 'istanbul-lib-coverage';
import report from 'istanbul-lib-report';
import reports from 'istanbul-reports';
import { openStudio } from '../src/studio.js';

async function visit(context, url, failures) {
  const page = await context.newPage();
  page.on('pageerror', error => failures.push(error.message));
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  await page.goto(url);
  return page;
}

async function checkLayout(page, width) {
  await page.setViewportSize({ width, height: 850 });
  const scroll = await page.locator('body').evaluate(body => body.ownerDocument.documentElement.scrollWidth);
  assert.ok(scroll <= width, page.url() + ' exceeds viewport at ' + width);
}

function visibleText(page, id, hasText) {
  return page.locator('#' + id).filter({ hasText }).waitFor({ state: 'visible' });
}

async function checkOverview(page) {
  await visibleText(page, 'connection', 'Live');
  await visibleText(page, 'database', '10,000');
  await checkLayout(page, 390);
  await checkLayout(page, 1320);
  await page.locator('#chart circle').first().waitFor();
  for (const metric of ['p95', 'rps', 'host']) {
    const control = page.locator('[data-chart="' + metric + '"]');
    await control.click();
    assert.equal(await control.getAttribute('aria-pressed'), 'true');
  }
  await page.locator('#plot').hover();
  await page.locator('#hint').waitFor();
  assert.ok(await page.locator('#shiftButton').isDisabled());

  await visibleText(page, 'shiftState', 'idle');
}

async function checkPublication(ops, student) {
  await ops.locator('nav a[href="#admin"]').click();
  await visibleText(ops, 'visibility', 'Published');
  await ops.locator('#withdraw').click();
  await ops.locator('#confirmAction').click();
  await visibleText(ops, 'visibility', 'Withdrawn');
  await student.reload();
  await visibleText(student, 'availability', 'Results unavailable');
  assert.ok(await student.locator('#lookup').isHidden());

  // The test browser uses UTC so datetime-local is independent of the host zone.
  const release = new Date(Date.now() + 3600000).toISOString().slice(0, 16);
  await ops.locator('#date').fill(release);
  await ops.locator('#scheduleButton').click();
  await ops.locator('#confirmAction').click();
  await visibleText(ops, 'visibility', 'Scheduled');
  await student.locator('#retry').click();
  await visibleText(student, 'availability', 'Release scheduled');
  await visibleText(student, 'countdown', /^\d{2} : \d{2} : \d{2}$/u);
  await ops.locator('#publish').click();
  await visibleText(ops, 'visibility', 'Published');
  await student.locator('#retry').click();
  await visibleText(student, 'availability', 'Results published');
}

async function download(page, selector) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
}

async function checkResults(page) {
  await checkLayout(page, 390);
  await page.locator('#registration').fill('ar2600001');
  await page.locator('#dob').fill('2004-11-08');
  await page.locator('#view').click();
  await page.locator('#issue').waitFor();
  assert.ok(await page.locator('#sheet').isHidden());

  await page.locator('#dob').fill('2005-03-14');
  await page.locator('#view').click();
  await visibleText(page, 'student', 'Mira Rao');
  assert.equal(await page.locator('#marks tr').count(), 6);
  assert.equal(await page.locator('#total').textContent(), '552 / 600');
  assert.equal(await page.locator('#grade').textContent(), 'A+');
  await checkLayout(page, 390);

  const { name, bytes: data } = await download(page, '#download');
  assert.equal(name, 'AR2600001-marksheet.pdf');
  assert.equal(data.toString('ascii', 0, 5), '%PDF-');
  assert.match(data.toString('latin1'), /%%EOF\s*$/u);
  await page.locator('#back').click();
  await checkLayout(page, 1320);
  await page.locator('#choices button').last().click();
  await visibleText(page, 'student', 'Zara Sen');
  await visibleText(page, 'verdict', 'Retake required');
  assert.equal(await page.locator('#grade').textContent(), 'F');
}

async function checkDrill(page) {
  await page.locator('nav a[href="#recovery"]').click();
  await page.locator('[data-drill="surge"]').click();
  await page.locator('#drillButton').click();
  await visibleText(page, 'outcome', 'Traffic surge');
  await visibleText(page, 'verdict', 'keep');
  await visibleText(page, 'diagnosis', 'Worker saturation');
  const rows = page.locator('#measurements tr');
  for (const key of ['Mismatches','Errors']) {
    const values = await rows.filter({ hasText: key }).locator('td').allTextContents();
    assert.deepEqual(values, [key, '0', '0']);
  }
  const latency = await page.locator('#compare b').allTextContents();
  assert.ok(Number.parseInt(latency[1], 10) < Number.parseInt(latency[0], 10), 'Expected lower replay latency');
  await page.locator('#filter').selectOption('issues');
  await visibleText(page, 'timeline', 'Worker saturation');
  await page.locator('#filter').selectOption('ok');
  await visibleText(page, 'timeline', 'Verifier');
  await page.locator('nav a[href="#overview"]').click();
  await page.locator('#chart polyline').first().waitFor();
  const markdown = await download(page, 'a[href="/report"]');
  assert.match(markdown.bytes.toString(), /Manual exercise/u);
  const log = await download(page, 'a[href="/log"]');
  const record = JSON.parse(log.bytes);
  assert.equal(record.scenario, 'surge');
  assert.equal(record.after.count, 24);
  assert.equal(record.certified, false);
}

function checkEvidencePolicy(url) {
  const html = readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/u)?.[1];
  assert.ok(policy, 'Missing evidence page content security policy');
  const rules = policy.split(';').map(rule => rule.trim());
  assert.ok(rules.includes("default-src 'none'"));
  for (const tag of ['script', 'style']) {
    const block = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0];
    const hash = createHash('sha256').update(block).digest('base64');
    const expected = tag + "-src 'sha256-" + hash + "'";
    assert.ok(rules.includes(expected), 'Review the changed block before updating the policy to ' + expected);
  }
}

async function checkEvidence(browser) {
  const file = new URL('../docs/evidence.html', import.meta.url);
  checkEvidencePolicy(file);
  const url = file.href;
  // Inspect the shipped headings before the interactive views replace their text.
  const staticPage = await browser.newPage({ offline: true, javaScriptEnabled: false });
  await staticPage.goto(url);
  const headings = await staticPage.locator('h1, h2, h3').allTextContents();
  assert.ok(headings.length > 0 && headings.every(title => title.trim().length > 0));
  await staticPage.close();

  const page = await browser.newPage({ offline: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(url);
  assert.deepEqual(errors, []);
  assert.equal(await page.locator('#decision').textContent(), 'Keep');
  await page.locator('#change').click();
  assert.equal(await page.locator('#decision').textContent(), 'Reject');
  await page.locator('nav a[href="#review"]').click();
  await visibleText(page, 'issueTitle', 'original line');
  await visibleText(page, 'finalTitle', 'Reviewed source · line');
  await page.locator('nav a[href="#handoff"]').click();
  await page.locator('#block').click();
  await visibleText(page, 'adviceTitle', 'Omega stops');
  await page.locator('nav a[href="#logs"]').click();
  await page.locator('#run').selectOption('operator');
  await visibleText(page, 'logTitle', '357 SQLite drills');
  await visibleText(page, 'trialTitle', 'Trial 145');
  await checkLayout(page, 390);
  assert.deepEqual(errors, []);
  await page.close();
}

async function coverage(pages) {
  const map = coverageLib.createCoverageMap({});
  const sources = new Map([
    ['/console.js', resolve('src/web/console.js')],
    ['/student.js', resolve('src/web/student.js')],
  ]);
  for (const page of pages) {
    for (const entry of await page.coverage.stopJSCoverage()) {
      if (!entry.url) continue;
      const path = sources.get(new URL(entry.url).pathname);
      if (!path) continue;
      const converter = v8toIstanbul(path, 0, { source: entry.source });
      await converter.load();
      converter.applyCoverage(entry.functions);
      map.merge(converter.toIstanbul());
      converter.destroy();
    }
  }
  assert.equal(map.files().length, sources.size, 'Coverage must include both browser scripts');
  reports.create('lcovonly', { file: 'lcov-browser.info' }).execute(
    report.createContext({ coverageMap: map, dir: process.cwd() }),
  );
  console.log('Browser checks passed. Line coverage ' + map.getCoverageSummary().lines.pct + '%.');
}

async function run(browser, url) {
  const context = await browser.newContext({ timezoneId: 'UTC' });
  context.setDefaultTimeout(15000);
  const failures = [];
  const ops = await visit(context, url, failures);
  await checkOverview(ops);
  const portal = await ops.locator('.portal-link').getAttribute('href');
  assert.equal(portal, '/student');
  const student = await visit(context, new URL(portal, url).href, failures);
  await checkPublication(ops, student);
  await checkResults(student);
  await checkDrill(ops);
  assert.deepEqual(failures, []);
  await coverage([ops, student]);
}

const dir = mkdtempSync(join(tmpdir(), 'apex-browser-'));
try {
  const app = await openStudio({ dir, port: 0, live: false });
  try {
    await checkPages(app.url);
  } finally {
    await app.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

async function checkPages(url) {
  const browser = await chromium.launch();
  try {
    await checkEvidence(browser);
    await run(browser, url);
  } finally {
    await browser.close();
  }
}
