// What a drawing paints with beyond one color, drawn by headless Chromium in a built app: gradients across a
// shape or between points, each canvas's own even with two on a page, shadows, and clips.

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
  await copyFile(new URL('../fixtures/screens/draw-paint.trb', import.meta.url), join(src, 'app.trb'));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 900, height: 700 }, reducedMotion: 'reduce' });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas svg').nth(9).locator('rect').last().waitFor({ state: 'attached', timeout: 5000 });
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** How light the pixels of a canvas are at the given points, each as a part of its width and height: 0 to 255. */
async function light(n: number, at: Array<[number, number]>): Promise<number[]> {
  const svg = page.locator('.tb-canvas svg').nth(n);
  const png = (await svg.screenshot({ animations: 'disabled' })).toString('base64');
  return page.evaluate(async ([png, at]) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    return at.map(([x, y]) => {
      const d = ctx.getImageData(Math.min(img.width - 1, Math.floor(x * img.width)), Math.min(img.height - 1, Math.floor(y * img.height)), 1, 1).data;
      return Math.round((d[0]! + d[1]! + d[2]!) / 3);
    });
  }, [png, at] as [string, Array<[number, number]>]);
}

test('a linear gradient runs across its shape, and two canvases on a page each draw their own', async () => {
  const [l1, r1] = await light(0, [[0.03, 0.5], [0.97, 0.5]]);
  const [l2, r2] = await light(1, [[0.03, 0.5], [0.97, 0.5]]);
  assert.ok(l1! < 60 && r1! > 200, `fade: ${l1} to ${r1}`);
  assert.ok(l2! > 200 && r2! < 60, `again: ${l2} to ${r2}`);
});

test('a radial gradient spreads from the middle', async () => {
  const [mid, edge] = await light(2, [[0.5, 0.5], [0.5, 0.97]]);
  assert.ok(mid! > 200 && edge! < 80, `glow: ${mid} to ${edge}`);
});

test('a gradient between points repeats past them', async () => {
  // black then white every 20 units, the band 200 long: the same at 5 and 25, the other at 15 and 35
  const [a, b, c, d] = await light(3, [[0.025, 0.5], [0.075, 0.5], [0.125, 0.5], [0.175, 0.5]]);
  assert.ok(a! < 60 && c! < 60 && b! > 200 && d! > 200, `band: ${a} ${b} ${c} ${d}`);
});

test('a shadow falls under its shape, outside it; an inset one inside it, over it', async () => {
  // the box ends at 30 and its shadow, 20 lower, at 50
  const [under, past, box] = await light(4, [[0.5, 0.67], [0.5, 0.92], [0.5, 0.33]]);
  assert.ok(under! < 60 && past! > 200 && box! > 200, `lifted: under ${under}, past ${past}, box ${box}`);
  const [edge, mid] = await light(5, [[0.5, 0.03], [0.5, 0.5]]);
  assert.ok(edge! < 60 && mid! > 200, `pressed: edge ${edge}, middle ${mid}`);
});

test('a clip shows only what is inside it; intersect keeps what both share, xor what only one has', async () => {
  const at: Array<[number, number]> = [[0.1, 0.5], [0.5, 0.5], [0.9, 0.5]];
  const [l, , r] = await light(6, at);
  assert.ok(l! < 60 && r! > 200, `clipped: ${l} ${r}`);
  const shared = await light(7, at);
  assert.ok(shared[0]! > 200 && shared[1]! < 60 && shared[2]! > 200, `shared: ${shared}`);
  const either = await light(8, at);
  assert.ok(either[0]! < 60 && either[1]! > 200 && either[2]! < 60, `either: ${either}`);
  const framed = await light(10, at);
  assert.ok(framed[0]! < 60 && framed[1]! > 200 && framed[2]! < 60, `framed: ${framed}`);
});

test('the pointer finds a clipped shape only where it shows, as event/shape asks', async () => {
  const hits = await page.locator('.tb-canvas svg').nth(8).evaluate((svg: Element) => {
    const r = svg.getBoundingClientRect();
    return [0.1, 0.5].map(x => document.elementsFromPoint(r.left + x * r.width, r.top + r.height / 2).some(e => e.tagName === 'rect' && svg.contains(e)));
  });
  assert.deepEqual(hits, [true, false]);
});

test('a clip stays where it was put when the drawing moves after it', async () => {
  // the box is drawn on the right half, the clip holds the left: nothing shows
  const [l, r] = await light(9, [[0.1, 0.5], [0.9, 0.5]]);
  assert.ok(l! > 200 && r! > 200, `moved: ${l} ${r}`);
});

test('no errors on the page', () => {
  assert.deepEqual(errors, []);
});
