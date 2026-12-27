// Paint as the add-on package trebol-paint in a built app in headless Chromium: an app that never imports it
// never downloads it, and its canvas stops at the first paint with the error on the console; an app that
// imports it downloads the package and paints, each canvas with defs of its own.

import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { withPaint } from './paint.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

type Opened = { page: Page; console: string[]; requests: string[] };

let dir = '';
const devs: Dev[] = [];
let browser: Browser;

/** Builds a fixture as an app of its own, with trebol-paint installed next to it, and opens it. */
async function open(fixture: string): Promise<Opened> {
  const app = join(dir, fixture);
  const src = join(app, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL(`../fixtures/screens/${fixture}.trb`, import.meta.url), join(src, 'app.trb'));
  await withPaint(app);
  await buildApp(src, join(app, 'site'));
  const dev = await startDev({ root: join(app, 'site'), port: 0 });
  devs.push(dev);
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, reducedMotion: 'reduce' });
  const out: Opened = { page, console: [], requests: [] };
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') out.console.push(m.text()); });
  page.on('pageerror', e => out.console.push(String(e)));
  page.on('request', r => out.requests.push(r.url()));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas > svg').first().waitFor({ state: 'attached', timeout: 5000 });
  return out;
}

let plain: Opened;
let painted: Opened;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-paint-bb-'));
  browser = await chromium.launch();
  plain = await open('paint-blackbox-plain');
  painted = await open('paint-blackbox');
  await painted.page.locator('.tb-canvas > svg').nth(1).locator('linearGradient').waitFor({ state: 'attached', timeout: 5000 });
});

after(async () => {
  await browser?.close();
  for (const d of devs) await d.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

test('an app that never imports trebol-paint never downloads it', () => {
  assert.deepEqual(plain.requests.filter(u => u.includes('trebol-paint')), []);
});

test('without the import the canvas stops at the shadow, and the console says so', async () => {
  const svg = plain.page.locator('.tb-canvas > svg').first();
  await plain.page.waitForTimeout(300);
  assert.equal(await svg.locator('rect').count(), 1, 'the box before the shadow is drawn, the one after it is not');
  assert.ok(plain.console.some(m => m.includes('unknown command shadow')), plain.console.join('\n'));
  assert.ok(!plain.console.some(m => /trebol-paint/.test(m)), 'Trebol never names the add-on in its errors');
});

test('an app that imports it downloads the package and paints with no error', async () => {
  assert.ok(painted.requests.some(u => /\/node_modules\/trebol-paint\/.*\.js$/.test(u)), painted.requests.join('\n'));
  assert.deepEqual(painted.console, []);
  const svg = painted.page.locator('.tb-canvas > svg').first();
  assert.equal(await svg.locator('linearGradient').count() > 0, true);
  assert.equal(await svg.locator('filter').count() > 0, true);
  assert.equal(await svg.locator('clipPath').count() > 0, true);
});

test('two canvases with the same drawing each paint with defs of their own', async () => {
  const r = await painted.page.evaluate(() => {
    const svgs = [...document.querySelectorAll('.tb-canvas > svg')];
    const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
    const refsOwn = svgs.every(svg => [...svg.querySelectorAll('[fill^="url"], [stroke^="url"], [filter^="url"], [clip-path^="url"]')]
      .every(e => ['fill', 'stroke', 'filter', 'clip-path'].map(a => e.getAttribute(a)).filter(v => v?.startsWith('url(#'))
        .every(v => svg.querySelector(`[id="${v!.slice(5, -1)}"]`) !== null)));
    return { dup: ids.length - new Set(ids).size, refsOwn, n: svgs.length };
  });
  assert.equal(r.n, 2);
  assert.equal(r.dup, 0, 'no id is used twice on the page');
  assert.equal(r.refsOwn, true, 'every paint a canvas refers to is in its own svg');
});
