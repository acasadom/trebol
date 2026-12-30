// The page shows a short handler's work whole: a handler longer than the scheduler's slice but shorter than
// the valve never leaves the page with half of its changes, `wait 0` is the quiet point that shows what came
// before it, and work longer than the valve is shown as it goes. In a built app in
// headless Chromium, every change of the two texts is recorded by a MutationObserver.

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

let dir = '';
let dev: Dev;
let browser: Browser;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-quiet-'));
  await mkdir(join(dir, 'src'));
  await copyFile(fileURLToPath(new URL('../fixtures/quiet/app.trb', import.meta.url)), join(dir, 'src', 'app.trb'));
  await buildApp(join(dir, 'src'), join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** Opens the app and records "first second" each time either text changes on the page. */
async function open(): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByText('b0').waitFor({ timeout: 5000 });
  await page.evaluate(() => {
    const w = window as unknown as { seen: string[] };
    w.seen = [];
    const texts = () => [...document.querySelectorAll('.tb-text')].map(e => e.textContent).join(' ');
    new MutationObserver(() => w.seen.push(texts())).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  return page;
}

const seen = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { seen: string[] }).seen);

test('a handler longer than a slice shows its changes together, never the first alone', async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Long' }).click();
  await page.getByText('b1').waitFor({ timeout: 10000 });
  const all = await seen(page);
  assert.ok(all.length > 0);
  assert.ok(!all.includes('a1 b0'), `the page showed half of the handler: ${JSON.stringify(all)}`);
  assert.equal(all.at(-1), 'a1 b1');
  await page.close();
});

test('wait 0 shows what the handler set before it', async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Breath' }).click();
  await page.getByText('b2').waitFor({ timeout: 10000 });
  const all = await seen(page);
  assert.ok(all.includes('a2 b0'), `wait 0 did not repaint: ${JSON.stringify(all)}`);
  assert.equal(all.at(-1), 'a2 b2');
  await page.close();
});

test('work longer than the valve is shown as it goes', async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Slow' }).click();
  await page.getByText('b3').waitFor({ timeout: 10000 });
  const all = await seen(page);
  assert.ok(all.includes('a3 b0'), `half a second of work showed nothing until the end: ${JSON.stringify(all)}`);
  assert.equal(all.at(-1), 'a3 b3');
  await page.close();
});
