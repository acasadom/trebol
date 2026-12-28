// A host that answers the page's requests itself needs the addresses of pictures, videos and backdrops, which
// the browser loads by itself: each goes through `globalThis.__trebol_asset` first, which may answer later.
// Checked in a built app in headless Chromium: the hook sees every address once, what it gives is what the
// element holds, and without a hook the address is used as it is.

import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { withPaint } from './paint.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

let dir = '';
let dev: Dev;
let browser: Browser;
const errors: string[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL('../fixtures/screens/asset-url.trb', import.meta.url), join(src, 'app.trb'));
  await withPaint(dir);
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const open = async (hook: boolean): Promise<Page> => {
  const page = await browser.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  if (hook) {
    // asks come back later, as a blob of the app's server would
    await page.addInitScript(() => {
      const w = window as unknown as { __asked: string[]; __trebol_asset: (u: string) => Promise<string> };
      w.__asked = [];
      w.__trebol_asset = async url => { w.__asked.push(url); await new Promise(r => setTimeout(r, 30)); return `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>')}#${url}`; };
    });
  }
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('img.tb-image').first().waitFor({ state: 'attached', timeout: 5000 });
  return page;
};

const held = (page: Page) => page.evaluate(() => {
  const all: Element[] = [];
  const walk = (r: Document | ShadowRoot): void => {
    r.querySelectorAll('*').forEach(e => { all.push(e); if (e.shadowRoot) walk(e.shadowRoot); });
  };
  walk(document);
  const one = (sel: string): Element => all.find(e => e.matches(sel))!;
  return {
    img: one('img.tb-image[alt="One"]').getAttribute('src'),
    poster: one('video').getAttribute('poster'),
    video: one('video').getAttribute('src'),
    back: all.map(e => (e as HTMLElement).style?.backgroundImage ?? '').find(s => s !== '') ?? '',
    asked: (window as unknown as { __asked?: string[] }).__asked ?? [],
  };
});

test('every address of an image, video, poster and backdrop goes through the hook, once', async () => {
  const page = await open(true);
  await page.waitForFunction(() => document.querySelector('img.tb-image[alt="One"]')?.getAttribute('src')?.startsWith('data:'));
  await page.waitForTimeout(200);
  const h = await held(page);
  assert.ok(h.img?.endsWith('#pics/one.svg'), String(h.img));
  assert.ok(h.poster?.endsWith('#pics/poster.svg'), String(h.poster));
  assert.ok(h.video?.endsWith('#clips/a.webm'), String(h.video));
  assert.ok(h.back.includes('#pics/back.svg'), h.back);
  assert.deepEqual([...h.asked].sort(), ['clips/a.webm', 'pics/a%20b%231.svg', 'pics/back.svg', 'pics/one.svg', 'pics/poster.svg']);
  await page.close();
});

/** The href of the picture drawn in the canvas, read many times while the canvas is drawn again. */
const drawn = (page: Page) => page.evaluate(() => document.querySelector('.tb-canvas svg image')?.getAttribute('href') ?? null);

test('a picture in a drawing gets what the hook gave at once when the drawing is made again, with no second ask', async () => {
  const page = await open(true);
  await page.waitForFunction(() => document.querySelector('.tb-canvas svg image')?.getAttribute('href')?.startsWith('data:'));
  const seen: (string | null)[] = [];
  // a new width draws a stretched canvas anew; a drawing of another shape too
  await page.setViewportSize({ width: 700, height: 600 });
  for (let k = 0; k < 5; k++) { seen.push(await drawn(page)); await page.waitForTimeout(10); }
  await page.getByRole('button', { name: 'Other' }).click();
  for (let k = 0; k < 5; k++) { seen.push(await drawn(page)); await page.waitForTimeout(10); }
  assert.ok(seen.every(h => h?.endsWith('#pics/one.svg')), JSON.stringify(seen));
  const h = await held(page);
  assert.equal(h.asked.filter(u => u === 'pics/one.svg').length, 1, JSON.stringify(h.asked));
  // another file in a drawing of the same shape goes through the hook too
  await page.getByRole('button', { name: 'Swap' }).click();
  await page.waitForFunction(() => document.querySelector('.tb-canvas svg image')?.getAttribute('href')?.endsWith('#pics/two.svg'));
  await page.close();
});

test('without a hook the address is used as it is', async () => {
  const page = await open(false);
  const h = await held(page);
  assert.equal(h.img, 'pics/one.svg');
  // a file's name is all of it: a space and a hash are escaped, not read as the end of the address
  assert.equal(await page.evaluate(() => document.querySelector('img.tb-image[alt="Hash"]')?.getAttribute('src')), 'pics/a%20b%231.svg');
  assert.equal(h.poster, 'pics/poster.svg');
  assert.equal(h.video, 'clips/a.webm');
  assert.ok(h.back.includes('pics/back.svg'), h.back);
  await page.close();
});

test('no page error', () => {
  assert.deepEqual(errors, []);
});
