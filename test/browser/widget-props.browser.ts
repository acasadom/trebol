// A widget's props may come from data the app does not trust: the ones that take HTML or run script are not set, the others are,
// in a built app in headless Chromium.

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
const warnings: string[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL('../fixtures/screens/widget-props.trb', import.meta.url), join(src, 'app.trb'));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); if (m.type() === 'warning') warnings.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('div[title="kept"]').waitFor({ state: 'attached', timeout: 5000 });
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

test('a property that takes HTML is not set; an ordinary one is', async () => {
  assert.equal(await page.locator('#injected, #outer').count(), 0);
  assert.equal(await page.locator('div[title="kept"]').innerHTML(), '');
});

test('a property the element will not take is passed over, and the ones after it are set', async () => {
  assert.equal(await page.locator('div[title="after"]').count(), 1);
});

test('a prop whose text is an address that runs script is not set, whatever its name; other addresses are', async () => {
  assert.equal(await page.locator('a[title="bad"]').getAttribute('href'), null);
  assert.equal(await page.locator('iframe[title="frame"]').getAttribute('src'), null);
  assert.equal(await page.locator('a[title="good"]').getAttribute('href'), 'https://example.com/');
});

test('a prop given as a list is read as the text the element makes of it', async () => {
  assert.equal(await page.locator('a[title="listed"]').getAttribute('href'), null);
  assert.equal(await page.locator('iframe[title="listed frame"]').getAttribute('src'), null);
});

test('a data: address is set only for a kind that runs no script; an xml page is not', async () => {
  assert.equal(await page.locator('iframe[title="xml frame"]').getAttribute('src'), null);
  assert.match((await page.locator('img[title="picture"]').getAttribute('src')) ?? '', /^data:image\/gif/);
});

test('a widget cannot be a script, so its text never runs', async () => {
  assert.equal(await page.locator('script[title="script"]').count(), 0);
  assert.equal(await page.evaluate(() => (window as unknown as { scripthit?: number; hit?: number }).scripthit ?? 0), 0);
  assert.equal(await page.evaluate(() => (window as unknown as { hit?: number }).hit ?? 0), 0);
});

test('every prop or tag left out is told on the console, naming it', () => {
  for (const name of ['innerHTML', 'outerHTML', 'href', 'src', '<script>']) {
    assert.ok(warnings.some(w => w.includes(name)), `${name} in ${JSON.stringify(warnings)}`);
  }
});

test('no errors on the page', () => assert.deepEqual(errors, []));
