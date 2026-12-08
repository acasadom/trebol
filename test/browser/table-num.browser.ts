// The header of a column of numbers sits on the right, as its numbers do, in a table that sorts (its header
// is a button) and in one that does not; a column of text keeps its header on the left. Checked by where the
// browser draws the header's text against its cell, in a built app in headless Chromium.

import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

let dir = '';
let dev: Dev;
let browser: Browser;
let page: Page;
const errors: string[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL('../fixtures/screens/table-num.trb', import.meta.url), join(src, 'app.trb'));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByText('Mountain', { exact: true }).first().waitFor({ timeout: 5000 });
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** For each header of the n-th table: whether it is a column of numbers, and the room left and right of its text. */
const heads = (n: number): Promise<{ num: boolean; left: number; right: number }[]> =>
  page.evaluate(n => {
    const all: Element[] = [];
    const walk = (r: Document | ShadowRoot): void => {
      r.querySelectorAll('table.tb-table').forEach(t => all.push(t));
      r.querySelectorAll('*').forEach(e => { if (e.shadowRoot) walk(e.shadowRoot); });
    };
    walk(document);
    return [...all[n]!.querySelectorAll('thead th')].map(th => {
      const cell = th.getBoundingClientRect();
      const range = document.createRange();
      const label = th.querySelector('.tb-sort > span') ?? th;
      range.selectNodeContents(label);
      const text = range.getBoundingClientRect();
      return { num: th.classList.contains('tb-num'), left: text.left - cell.left, right: cell.right - text.right };
    });
  }, n);

for (const [n, what] of [[0, 'sorts'], [1, 'does not sort']] as const) {
  test(`a table that ${what}: headers of numbers on the right, of text on the left`, async () => {
    const [bike, hours, estimate] = await heads(n);
    assert.deepEqual([bike!.num, hours!.num, estimate!.num], [false, true, true]);
    assert.ok(bike!.left < bike!.right, `Bike is on the left: ${JSON.stringify(bike)}`);
    assert.ok(hours!.right < hours!.left, `Hours is on the right: ${JSON.stringify(hours)}`);
    assert.ok(estimate!.right < estimate!.left, `Estimate is on the right: ${JSON.stringify(estimate)}`);
    assert.deepEqual(errors, []);
  });
}

test('a value of a row changed in place to text puts the header of its column back on the left', async () => {
  await page.getByRole('button', { name: 'Break', exact: true }).click();
  await page.waitForFunction(() => {
    const all: Element[] = [];
    const walk = (r: Document | ShadowRoot): void => {
      r.querySelectorAll('table.tb-table').forEach(t => all.push(t));
      r.querySelectorAll('*').forEach(e => { if (e.shadowRoot) walk(e.shadowRoot); });
    };
    walk(document);
    return all.slice(0, 2).every(t => !t.querySelectorAll('thead th')[1]!.classList.contains('tb-num'));
  }, null, { timeout: 3000 });
  const [bike, hours, estimate] = await heads(0);
  assert.deepEqual([bike!.num, hours!.num, estimate!.num], [false, false, true]);
  assert.deepEqual(errors, []);
});

test('an object row changed in place puts the header of its column back on the left, and not before', async () => {
  const [, hoursBefore] = await heads(2);
  assert.equal(hoursBefore!.num, true);
  await page.getByRole('button', { name: 'Break object', exact: true }).click();
  await page.waitForFunction(() => {
    const all: Element[] = [];
    const walk = (r: Document | ShadowRoot): void => {
      r.querySelectorAll('table.tb-table').forEach(t => all.push(t));
      r.querySelectorAll('*').forEach(e => { if (e.shadowRoot) walk(e.shadowRoot); });
    };
    walk(document);
    return !all[2]!.querySelectorAll('thead th')[1]!.classList.contains('tb-num');
  }, null, { timeout: 3000 });
  const [bike, hours, estimate] = await heads(2);
  assert.deepEqual([bike!.num, hours!.num, estimate!.num], [false, false, true]);
  assert.deepEqual(errors, []);
});
