// Edges of the draw dialect drawn by headless Chromium: a gradient with no points on a straight flat or upright
// line, or on a box or an ellipse with no height, and all but a box under a very small scale (docs/reference/draw.md).

import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { withPaint } from './paint.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

const CANVAS = ['flat fade', 'upright fade', 'flat glow', 'flat ellipse', 'flat box', 'turned flat', 'frame control', 'tiny frame'];
let dir = '';
let dev: Dev;
let browser: Browser;
let page: Page;
const errors: string[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL('../fixtures/screens/draw-edges.trb', import.meta.url), join(src, 'app.trb'));
  await withPaint(dir);
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 900, height: 900 }, reducedMotion: 'reduce' });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas > svg').nth(CANVAS.length - 1).locator('rect').last().waitFor({ state: 'attached', timeout: 5000 });
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** How light the pixels of a canvas are at the given points, each as a part of its width and height: 0 to 255. */
async function light(name: string, at: Array<[number, number]>): Promise<number[]> {
  const svg = page.locator('.tb-canvas > svg').nth(CANVAS.indexOf(name));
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

test('a linear pen with no points on a flat line runs black to white, left to right, along it', async () => {
  const [l, m, r] = await light('flat fade', [[0.05, 0.5], [0.5, 0.5], [0.95, 0.5]]);
  assert.ok(l! < 70 && m! > 90 && m! < 170 && r! > 185, `flat: ${l} ${m} ${r}`);
});

test('a linear pen with no points on an upright line runs left to right across its thickness, all along it', async () => {
  // the line is 10 thick at 10, from 5 to 15 of 20
  for (const y of [0.1, 0.5, 0.9]) {
    const [l, r] = await light('upright fade', [[0.3, y], [0.7, y]]);
    assert.ok(l! < 110 && r! > 145 && r! - l! > 60, `upright at ${y}: ${l} to ${r}`);
  }
});

test('a radial pen with no points on a flat line spreads from its middle to its ends', async () => {
  const [l, m, r] = await light('flat glow', [[0.03, 0.5], [0.5, 0.5], [0.97, 0.5]]);
  assert.ok(m! > 200 && l! < 70 && r! < 70, `glow: ${l} ${m} ${r}`);
});

test('an ellipse and a box with no height are drawn by a gradient pen, black to white', async () => {
  for (const name of ['flat ellipse', 'flat box']) {
    const [l, r] = await light(name, [[0.1, 0.5], [0.9, 0.5]]);
    assert.ok(l! < 90 && r! > 165, `${name}: ${l} to ${r}`);
  }
});

test('a flat line turned half round has its gradient turned with it', async () => {
  const [l, r] = await light('turned flat', [[0.05, 0.5], [0.95, 0.5]]);
  assert.ok(l! > 185 && r! < 70, `turned: ${l} to ${r}`);
});

test('a control: all but a box, drawn at its own size, leaves the box empty and covers the rest', async () => {
  const [inBox, past] = await light('frame control', [[0.25, 0.5], [0.75, 0.5]]);
  assert.ok(inBox! > 200 && past! < 60, `control: box ${inBox}, past ${past}`);
});

test('all but a box covers the canvas past it even when the shape is drawn very small', async () => {
  // Chromium drops what a clip holds past about 2^23 units of the shape's own space (at scale 1e-5 a clip covers
  // 80 pixels at most, at 1e-6 nothing), whatever the clip is made of: 2e-5 is small enough that a canvas-wide
  // clip counted in canvas units would miss, big enough that Chromium still covers the canvas
  const [inBox, past, farRight] = await light('tiny frame', [[0.25, 0.5], [0.75, 0.5], [0.97, 0.9]]);
  assert.ok(inBox! > 200 && past! < 60 && farRight! < 60, `frame: box ${inBox}, past ${past}, corner ${farRight}`);
});

test('no errors on the page', () => {
  assert.deepEqual(errors, []);
});
