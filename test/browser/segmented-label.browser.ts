// A segmented radio in a form shows its label in the label column like any other field, and one outside a
// form (a toolbar, a view switch) keeps it for screen readers only. Both stay labelled, in headless Chromium.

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

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL('../fixtures/screens/segmented-label.trb', import.meta.url), join(src, 'app.trb'));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByText('How it starts', { exact: true }).waitFor({ timeout: 5000 });
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const box = (text: string) => page.getByText(text, { exact: true }).boundingBox();

test('in a form the three labels line up in one column', async () => {
  const [a, b, c] = [await box('Name'), await box('How it starts'), await box('Other')];
  assert.ok(a && b && c);
  assert.ok(b.width > 20 && b.height > 8, 'the label of the segmented radio is on show');
  assert.equal(Math.round(b.x), Math.round(a.x));
  assert.equal(Math.round(c.x), Math.round(a.x));
  assert.ok(a.y < b.y && b.y < c.y);
});

test('in a row of a form its label shows like that of the field beside it', async () => {
  const [city, mode] = [await box('City'), await box('Mode')];
  assert.ok(city && mode);
  assert.ok(mode.width > 20 && mode.height > 8, `the label is on show: ${JSON.stringify(mode)}`);
  assert.equal(Math.round(mode.y), Math.round(city.y));
});

test('outside a form the label of a segmented radio stays for screen readers only', async () => {
  const v = await box('View');
  assert.ok(v && v.width <= 1 && v.height <= 1);
});

test('both radio groups are still labelled for a screen reader', async () => {
  for (const name of ['How it starts', 'View']) {
    assert.equal(await page.getByRole('radiogroup', { name }).count(), 1, name);
  }
});
