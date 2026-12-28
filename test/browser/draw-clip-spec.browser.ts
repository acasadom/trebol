// Clips in a built app in headless Chromium, tested from the docs (docs/ui/10-charts.md "Only part of it",
// docs/_reference/21-draw.md "clip"): what the page paints, read from its pixels, and what the pointer finds.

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
  await copyFile(new URL('../fixtures/screens/draw-clip-spec.trb', import.meta.url), join(src, 'app.trb'));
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

const CANVAS = ['replace', 'intersect', 'union', 'xor', 'exclude', 'block', 'push', 'moved', 'rotated', 'in-transform',
  'scaled', 'wide', 'shadow', 'gradient', 'gradient-plain', 'line', 'text', 'text-plain', 'pointer', 'pointer-ring',
  'hidden', 'moving', 'jump', 'twin-a', 'twin-b', 'many', 'far', 'tiny', 'control'];

async function open(motion: 'reduce' | 'no-preference' = 'reduce', width = 900): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 1400 }, reducedMotion: motion });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas svg').nth(CANVAS.length - 1).waitFor({ state: 'attached', timeout: 5000 });
  await page.locator('.tb-canvas svg').nth(CANVAS.indexOf('many')).locator('rect').first().waitFor({ state: 'attached', timeout: 5000 });
  await page.waitForTimeout(300);
  return page;
}

const svgOf = (page: Page, name: string) => page.locator('.tb-canvas svg').nth(CANVAS.indexOf(name));

type RGBA = [number, number, number, number];
interface Pixels { at: (fx: number, fy: number) => RGBA; w: number; h: number; all: RGBA[] }

/** The pixels of a canvas, as a function from a fraction of its width and height to a color. */
async function pixels(page: Page, name: string): Promise<Pixels> {
  const svg = svgOf(page, name);
  await svg.scrollIntoViewIfNeeded();
  const png = await svg.screenshot();
  const data = await page.evaluate(async (b64: string) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, d: Array.from(x.getImageData(0, 0, img.width, img.height).data) };
  }, png.toString('base64'));
  const px = (x: number, y: number): RGBA => {
    const i = (y * data.w + x) * 4; return [data.d[i]!, data.d[i + 1]!, data.d[i + 2]!, data.d[i + 3]!];
  };
  const all: RGBA[] = [];
  for (let y = 0; y < data.h; y++) for (let x = 0; x < data.w; x++) all.push(px(x, y));
  return { w: data.w, h: data.h, all, at: (fx, fy) => px(Math.min(data.w - 1, Math.floor(fx * data.w)), Math.min(data.h - 1, Math.floor(fy * data.h))) };
}

const light = (c: RGBA) => (c[0] + c[1] + c[2]) / 3;
const dark = (c: RGBA) => light(c) < 70;
const reddish = (c: RGBA) => c[0] > 150 && c[0] > c[1] + 80 && c[0] > c[2] + 80;
const colored = (c: RGBA) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) > 60;

/** Checks dark (true) or not (false) at points given as [x, y] in a 100-unit canvas space. */
async function expect(page: Page, name: string, spots: [number, number, boolean][], size: [number, number] = [100, 100]): Promise<void> {
  const p = await pixels(page, name);
  const bad = spots.filter(([x, y, d]) => dark(p.at(x / size[0], y / size[1])) !== d)
    .map(([x, y, d]) => `${x}x${y} should ${d ? '' : 'not '}be dark: ${p.at(x / size[0], y / size[1])}`);
  assert.deepEqual(bad, [], `${name}: ${bad.join('; ')}`);
}

test('a control: a plain black box paints dark pixels', async () => {
  const page = await open();
  await expect(page, 'control', [[10, 10, true], [90, 90, true]]);
  await page.close();
});

test('each mode shows the shapes after it where the docs say (21-draw.md clip)', async () => {
  const page = await open();
  await expect(page, 'replace', [[40, 40, true], [10, 10, false], [80, 80, false], [40, 80, false]]);
  await expect(page, 'intersect', [[50, 50, true], [20, 20, false], [80, 80, false], [20, 80, false]]);
  await expect(page, 'union', [[20, 20, true], [80, 80, true], [50, 50, false], [20, 80, false]]);
  await expect(page, 'xor', [[20, 20, true], [80, 80, true], [50, 50, false], [20, 80, false]]);
  await expect(page, 'exclude', [[10, 10, true], [90, 50, true], [50, 50, false]]);
  await page.close();
});

test('with a block only the block is clipped; a push keeps its own clip', async () => {
  const page = await open();
  const b = await pixels(page, 'block');
  assert.ok(dark(b.at(0.25, 0.25)) && !dark(b.at(0.75, 0.25)), `the block's box shows only in the clip: ${b.at(0.25, 0.25)} ${b.at(0.75, 0.25)}`);
  assert.ok(reddish(b.at(0.25, 0.75)) && reddish(b.at(0.75, 0.75)), `the box after the block is whole: ${b.at(0.75, 0.75)}`);
  await expect(page, 'push', [[25, 25, true], [75, 25, false], [25, 75, true], [75, 75, true]]);
  await page.close();
});

test('the box stays where it was put after translate and rotate, and a clip after a transform is in its space', async () => {
  const page = await open();
  await expect(page, 'moved', [[10, 50, false], [40, 50, true], [75, 50, false]]);
  await expect(page, 'rotated', [[25, 25, true], [75, 75, false], [75, 25, false], [45, 10, true]]);
  await expect(page, 'in-transform', [[25, 50, false], [60, 50, true], [85, 50, false]]);
  await expect(page, 'scaled', [[30, 30, true], [15, 15, false], [50, 50, false]]);
  await page.close();
});

test('a canvas drawn wider than its size spreads the clip box with the shapes', async () => {
  const page = await open('reduce', 1200);
  const p = await pixels(page, 'wide');
  assert.ok(p.w > 3 * p.h * 5, `drawn wide: ${p.w}x${p.h}`);
  assert.ok(dark(p.at(0.25, 0.5)) && dark(p.at(0.48, 0.5)), `the left half: ${p.at(0.25, 0.5)} ${p.at(0.48, 0.5)}`);
  assert.ok(!dark(p.at(0.52, 0.5)) && !dark(p.at(0.8, 0.5)), `the right half: ${p.at(0.52, 0.5)} ${p.at(0.8, 0.5)}`);
  await page.close();
});

test('a shape\'s shadow is clipped with it', async () => {
  const page = await open();
  const p = await pixels(page, 'shadow');
  // box 10..40 red, shadow 20x20 black at 30..60; clip 0..50
  assert.ok(reddish(p.at(0.25, 0.25)), `the shape: ${p.at(0.25, 0.25)}`);
  assert.ok(dark(p.at(0.45, 0.45)), `its shadow inside the clip: ${p.at(0.45, 0.45)}`);
  assert.ok(!dark(p.at(0.55, 0.55)), `and not past the clip: ${p.at(0.55, 0.55)}`);
  await page.close();
});

test('a gradient under a clip still runs across the whole shape: inside the clip it is the same as without one', async () => {
  const page = await open();
  const g = await pixels(page, 'gradient'), plain = await pixels(page, 'gradient-plain');
  for (const fx of [0.1, 0.3, 0.45]) {
    const a = g.at(fx, 0.5), b = plain.at(fx, 0.5);
    assert.ok(a.slice(0, 3).every((v, i) => Math.abs(v - b[i]!) < 10), `at ${fx}: ${a} as without the clip ${b}`);
  }
  assert.ok(colored(plain.at(0.75, 0.5)) && !colored(g.at(0.75, 0.5)), `past the clip nothing of it: ${g.at(0.75, 0.5)}`);
  await page.close();
});

test('lines and text are clipped too', async () => {
  const page = await open();
  await expect(page, 'line', [[25, 10, true], [75, 10, false]], [100, 20]);
  const t = await pixels(page, 'text'), plain = await pixels(page, 'text-plain');
  const darkIn = (p: Pixels, x0: number, x1: number) => {
    let n = 0;
    for (let y = 0; y < p.h; y++) for (let x = Math.floor(x0 * p.w); x < Math.floor(x1 * p.w); x++) if (dark(p.all[y * p.w + x]!)) n++;
    return n;
  };
  assert.ok(darkIn(plain, 0.55, 1) > 50, `control: the plain text reaches the right half: ${darkIn(plain, 0.55, 1)}`);
  assert.ok(darkIn(t, 0, 0.45) > 50, `the clipped text shows on the left: ${darkIn(t, 0, 0.45)}`);
  assert.equal(darkIn(t, 0.55, 1), 0, 'and nothing of it past the clip');
  await page.close();
});

test('the pointer finds a clipped shape only where it shows (event/shape)', async () => {
  const page = await open();
  const click = async (name: string, x: number, y: number) => {
    const svg = svgOf(page, name);
    await svg.scrollIntoViewIfNeeded();
    const r = (await svg.boundingBox())!;
    await page.mouse.click(r.x + (x / 100) * r.width, r.y + (y / 100) * r.height);
    await page.waitForTimeout(100);
    return page.getByText(/^shape /).first().innerText();
  };
  assert.equal(await click('pointer', 25, 50), 'shape top', 'where the clipped shape shows, it is found');
  assert.equal(await click('pointer', 75, 50), 'shape back', 'where it is clipped away, the shape under it is found');
  assert.equal(await click('pointer-ring', 10, 10), 'shape ring', 'the frame around the hole');
  assert.equal(await click('pointer-ring', 50, 50), 'shape none', 'the hole: no shape');
  await page.close();
});

test('a canvas shown after being hidden is clipped', async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Show' }).click();
  await page.waitForTimeout(400);
  await expect(page, 'hidden', [[40, 40, true], [10, 10, false], [80, 80, false]]);
  await page.close();
});

test('a clip that moves slides from its old box to the new one', async () => {
  const page = await open('no-preference');
  // each frame, how far right the box is found by the pointer (which finds it only where it shows)
  const seen = svgOf(page, 'moving').evaluate((svg: Element) => new Promise<number[]>(done => {
    const out: number[] = [];
    const start = performance.now();
    const look = (): void => {
      const r = svg.getBoundingClientRect();
      let edge = 0;
      for (let x = 1; x < 100; x += 2) {
        const e = document.elementFromPoint(r.left + (x / 100) * r.width, r.top + r.height / 2);
        if (e && svg.contains(e) && e.tagName === 'rect') edge = x;
      }
      out.push(edge);
      if (performance.now() - start < 1500) requestAnimationFrame(look); else done(out);
    };
    requestAnimationFrame(look);
  }));
  await page.getByRole('button', { name: 'Slide' }).click();
  const edges = await seen;
  assert.ok(edges.length > 5, `frames: ${edges.length}`);
  assert.ok(edges[edges.length - 1]! >= 77, `it ends at the new box: ${edges[edges.length - 1]}`);
  const between = edges.filter(e => e > 23 && e < 77);
  assert.ok(between.length > 0, `some frame shows the box between 20 and 80: ${edges.join(' ')}`);
  for (let i = 1; i < edges.length; i++) assert.ok(edges[i]! >= edges[i - 1]! - 2, `it only grows: ${edges.join(' ')}`);
  await expect(page, 'moving', [[70, 50, true], [90, 50, false]]);
  await page.close();
});

test('with less motion asked for, a changed clip shows at once', async () => {
  const page = await open('reduce');
  await page.getByRole('button', { name: 'Jump' }).click();
  await page.waitForTimeout(60);
  await expect(page, 'jump', [[70, 50, true], [90, 50, false]]);
  await page.close();
});

test('two canvases with clips each clip by their own box, and no id on the page is used twice', async () => {
  const page = await open();
  await expect(page, 'twin-a', [[25, 50, true], [75, 50, false]]);
  await expect(page, 'twin-b', [[25, 50, false], [75, 50, true]]);
  const dup = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
    return ids.filter((id, i) => ids.indexOf(id) !== i);
  });
  assert.deepEqual(dup, [], 'ids are unique on the page');
  const foreign = await page.evaluate(() => [...document.querySelectorAll('.tb-canvas svg')].flatMap(svg =>
    [...svg.querySelectorAll('[clip-path]')].map(e => /url\(#([^)]+)\)/.exec(e.getAttribute('clip-path')!)?.[1])
      .filter(id => id && !svg.querySelector(`[id="${id}"]`))));
  assert.deepEqual(foreign, [], 'every clip a canvas uses is its own');
  await page.close();
});

test('a thousand shapes under one clip are drawn, clipped', async () => {
  const page = await open();
  await expect(page, 'many', [[25, 50, true], [75, 50, false]]);
  await page.close();
});

test('a clip put down far from the origin sits where the transforms put it', async () => {
  const page = await open();
  // translate -3000000x0: the box 3000000..3000050 is 0..50 on the canvas, taken out of everything by exclude
  await expect(page, 'far', [[25, 50, false], [75, 50, true]]);
  await page.close();
});

test('a clip put down under a tiny scale sits where the transforms put it', async () => {
  const page = await open();
  // scale 0.001: the box 10000..50000 is 10..50 on the canvas, and scale 1000 brings the shape back to full size
  await expect(page, 'tiny', [[30, 30, true], [75, 75, false], [5, 5, false]]);
  await page.close();
});

// docs silent: "nothing leaks outside the canvas" is read as: no page CSS rule points at a clip (url(#...)).
test('no style the clips need is added to the page', async () => {
  const page = await open();
  const rules = await page.evaluate(() => [...document.styleSheets].flatMap(s => { try { return [...s.cssRules].map(r => r.cssText); } catch { return []; } })
    .filter(t => /url\(#/.test(t)));
  assert.deepEqual(rules, [], 'clips live in each canvas, not in page CSS');
  await page.close();
});

test('no console errors or page errors', () => {
  assert.deepEqual(errors, []);
});
