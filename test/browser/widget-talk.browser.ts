// A widget's element shares more than its value: events whose detail gives words of `event`, select and menu as on
// Trebol's faces, facets kept in step both ways, and methods the program calls with act; in a built app in headless
// Chromium.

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

const call = (js: string): Promise<unknown> => page.evaluate(`document.querySelector('net-view').${js}`);
const sees = (text: string | RegExp): Promise<void> => page.getByText(text).first().waitFor({ timeout: 5000 });

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  for (const f of ['app.trb', 'net-view.js']) await copyFile(new URL(`../fixtures/widget-talk/${f}`, import.meta.url), join(src, f));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await sees('nothing yet');
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

test("an event's detail gives each of its keys as a word of event", async () => {
  await call('expand(7)');
  await sees('expand 7');
});

test('select sent by the element chooses: selected is its row, and on-select runs with row and its words', async () => {
  await call("pick(3, 'node')");
  await sees('chose 3 node');
  // selected is a facet: it went back to the element as the face has it
  assert.deepEqual(await call('selected'), { id: 3 });
});

test("menu opens the face's menu where it says, after the select sent before it has run, and on-menu has its row", async () => {
  await call("pick(5, 'edge')");
  await call('menuAt(5, 40, 60)');
  const item = page.getByRole('menuitem', { name: 'Cut' });
  await item.waitFor({ timeout: 5000 });
  const box = await page.getByRole('menu').boundingBox();
  assert.ok(box !== null && Math.abs(box.x - 40) <= 4 && Math.abs(box.y - 60) <= 4, JSON.stringify(box));
  await item.click();
  await sees('cut on 5');
});

test('a facet the element changed is read back on change, without running on-change; the value did not change', async () => {
  await call('drag()');
  await page.getByRole('button', { name: 'Spots' }).click();
  await sees('spots [[1 10 20 true]] changes 0');
});

test("a facet the program sets reaches the element's property, once per change", async () => {
  await page.getByRole('button', { name: 'Mark' }).click();
  await page.waitForFunction(() => (window as unknown as { sets: string[] }).sets.includes('[1,2]'));
  await page.getByRole('button', { name: 'Mark' }).click();
  await page.getByRole('button', { name: 'Spots' }).click();
  await sees(/^spots/);
  assert.deepEqual(await page.evaluate(() => (window as unknown as { sets: string[] }).sets.filter(s => s === '[1,2]').length), 1);
});

test('act calls a method the style names, with the values given, and waits for its promise', async () => {
  await page.getByRole('button', { name: 'Fit' }).click();
  await sees('fit 1 all');
});

test("a method's rejected promise is an error act gives, naming it", async () => {
  await page.getByRole('button', { name: 'Broken' }).click();
  await sees(/act: broken: cannot here/);
});

test('a change in place inside the value reaches the element, however deep; the same value again is not set again', async () => {
  const value = (): Promise<unknown> => call('value');
  const click = (name: string): Promise<void> => page.getByRole('button', { name, exact: true }).click();
  await click('Fill');
  await page.waitForFunction(() => JSON.stringify((document.querySelector('net-view') as unknown as { value: unknown }).value) === '[1,2]');
  await click('Grow');
  await page.waitForFunction(() => JSON.stringify((document.querySelector('net-view') as unknown as { value: unknown }).value) === '[1,2,3]');
  await click('Deep');
  await page.waitForFunction(() => JSON.stringify((document.querySelector('net-view') as unknown as { value: unknown }).value) === '[{"a":1}]');
  await click('Poke');
  await page.waitForFunction(() => JSON.stringify((document.querySelector('net-view') as unknown as { value: unknown }).value) === '[{"a":2}]');
  assert.deepEqual(await value(), [{ a: 2 }]);
});

test('no errors on the page', () => assert.deepEqual(errors, []));
