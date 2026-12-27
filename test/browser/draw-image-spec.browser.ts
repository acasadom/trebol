// Pictures in a drawing in a built app in headless Chromium, tested from the docs (docs/reference/draw.md
// "image", docs/ui/10-charts.md "Pictures in a drawing"): what the page paints, read from its pixels, and what
// the pointer finds. The picture is pic.svg, 40x20: black on its left half, red on its right half.

import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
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
  await copyFile(new URL('../fixtures/screens/draw-image-spec.trb', import.meta.url), join(src, 'app.trb'));
  await withPaint(dir);
  await writeFile(join(src, 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20">'
    + '<rect width="20" height="20" fill="#000"/><rect x="20" width="20" height="20" fill="#f00"/></svg>');
  await writeFile(join(src, 'blue.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20">'
    + '<rect width="40" height="20" fill="#00f"/></svg>');
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const CANVAS = ['stretched', 'reversed', 'own', 'none', 'equal', 'crop-own', 'crop-none', 'crop-box', 'crop-out', 'faint',
  'over', 'under', 'word', 'moved', 'rotated', 'scaled', 'after', 'clipped', 'push', 'shadow', 'wide', 'wide-crop',
  'pointer', 'pointer-own', 'pointer-clip', 'moving', 'swap', 'many', 'control'];

async function open(opts: { motion?: 'reduce' | 'no-preference'; width?: number; scheme?: 'light' | 'dark' } = {}): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: opts.width ?? 900, height: 1400 }, reducedMotion: opts.motion ?? 'reduce', colorScheme: opts.scheme ?? 'light' });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas svg').nth(CANVAS.length - 1).waitFor({ state: 'attached', timeout: 5000 });
  // the pictures load: wait until every image element of the page has been decoded or failed
  await page.waitForFunction(() => document.querySelectorAll('.tb-canvas svg image').length >= 1000, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(600);
  return page;
}

const svgOf = (page: Page, name: string) => page.locator('.tb-canvas > svg').nth(CANVAS.indexOf(name));

type RGBA = [number, number, number, number];
interface Pixels { at: (fx: number, fy: number) => RGBA; w: number; h: number; all: RGBA[] }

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

const black = (c: RGBA) => c[0] < 40 && c[1] < 40 && c[2] < 40;
const red = (c: RGBA) => c[0] > 200 && c[1] < 60 && c[2] < 60;
const blue = (c: RGBA) => c[2] > 200 && c[0] < 60 && c[1] < 60;
/** The page under the canvas: neither of the picture's colors. */
const bare = (c: RGBA) => !black(c) && !red(c) && !blue(c);

type Want = 'black' | 'red' | 'bare' | 'blue';
const is: Record<Want, (c: RGBA) => boolean> = { black, red, bare, blue };

/** Checks the color at points given as [x, y] in the canvas's own space (100x100 unless said). */
async function expect(page: Page, name: string, spots: [number, number, Want][], size: [number, number] = [100, 100]): Promise<void> {
  const p = await pixels(page, name);
  const bad = spots.filter(([x, y, w]) => !is[w](p.at(x / size[0], y / size[1])))
    .map(([x, y, w]) => `${x}x${y} should be ${w}: ${p.at(x / size[0], y / size[1])}`);
  assert.deepEqual(bad, [], `${name}: ${bad.join('; ')}`);
}

test('a control: a plain black box paints black pixels', async () => {
  const page = await open();
  await expect(page, 'control', [[10, 10, 'black'], [90, 90, 'black']]);
  await page.close();
});

test('with two corners the picture is stretched to their box, the corners in any order', async () => {
  const page = await open();
  for (const n of ['stretched', 'reversed']) await expect(page, n, [[10, 10, 'black'], [40, 90, 'black'], [60, 10, 'red'], [90, 90, 'red']]);
  await page.close();
});

test('with one corner it is its own size there; with none, its own size at 0x0', async () => {
  const page = await open();
  // 40x20 at 10x10: 10..30 black, 30..50 red, 10..30 down
  await expect(page, 'own', [[15, 20, 'black'], [28, 20, 'black'], [32, 20, 'red'], [48, 20, 'red'], [55, 20, 'bare'], [20, 35, 'bare'], [5, 5, 'bare']]);
  await expect(page, 'none', [[5, 10, 'black'], [25, 10, 'red'], [45, 10, 'bare'], [10, 25, 'bare']]);
  await page.close();
});

test('two corners in the same place draw nothing', async () => {
  const page = await open();
  const p = await pixels(page, 'equal');
  assert.ok(p.all.every(c => bare(c)), 'no pixel of the picture anywhere');
  await page.close();
});

test('crop shows only that part, in its own pixels with one corner or none, stretched to two', async () => {
  const page = await open();
  // crop 15x0 10x20 at 10x10: 10..15 black (picture 15..20), 15..20 red (picture 20..25), 10..30 down
  await expect(page, 'crop-own', [[12, 20, 'black'], [18, 20, 'red'], [25, 20, 'bare'], [12, 35, 'bare']]);
  // crop 20x0 20x20 with no corner: 0..20 at 0x0, all red
  await expect(page, 'crop-none', [[5, 5, 'red'], [15, 15, 'red'], [25, 10, 'bare'], [10, 25, 'bare']]);
  // the red half stretched to the whole canvas
  await expect(page, 'crop-box', [[5, 5, 'red'], [50, 50, 'red'], [95, 95, 'red']]);
  await page.close();
});

test('a part outside the picture shows nothing', async () => {
  const page = await open();
  const p = await pixels(page, 'crop-out');
  assert.ok(p.all.every(c => bare(c)), 'no pixel of the picture anywhere');
  await page.close();
});

test('a percent shows that much of it; more counts as 100%, less than 0% as 0%', async () => {
  const page = await open();
  const f = await pixels(page, 'faint'), bg = await pixels(page, 'equal');
  const under = bg.at(0.5, 0.5);
  const half = f.at(0.25, 0.5);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(half[i]! - under[i]! / 2) < 20, `half of black over the page: ${half} over ${under}`);
  const rh = f.at(0.75, 0.5);
  assert.ok(Math.abs(rh[0]! - (255 + under[0]!) / 2) < 20 && Math.abs(rh[1]! - under[1]! / 2) < 20, `half of red over the page: ${rh}`);
  await expect(page, 'over', [[25, 50, 'black'], [75, 50, 'red']]);
  const u = await pixels(page, 'under');
  assert.ok(u.all.every(c => bare(c)), 'below 0% nothing of it shows');
  await page.close();
});

test('a word set to a file draws the file', async () => {
  const page = await open();
  await expect(page, 'word', [[25, 50, 'black'], [75, 50, 'red']]);
  await page.close();
});

test('transforms before it move, turn and grow it; one after it does not', async () => {
  const page = await open();
  await expect(page, 'moved', [[25, 50, 'bare'], [60, 50, 'black'], [90, 50, 'red']]);
  await expect(page, 'rotated', [[25, 50, 'red'], [75, 50, 'black']]);
  await expect(page, 'scaled', [[25, 50, 'black'], [75, 50, 'red']]);
  await expect(page, 'after', [[25, 50, 'black'], [75, 50, 'red']]);
  await page.close();
});

test('a clip shows it only inside its box; a push keeps its own transforms', async () => {
  const page = await open();
  await expect(page, 'clipped', [[25, 50, 'black'], [45, 50, 'black'], [55, 50, 'bare'], [75, 50, 'bare']]);
  await expect(page, 'push', [[60, 25, 'black'], [90, 25, 'red'], [20, 25, 'bare'], [10, 75, 'black'], [40, 75, 'red'], [75, 75, 'bare']]);
  await page.close();
});

test('a shadow falls under it', async () => {
  const page = await open();
  // the picture at 10..40, black 10..25, red 25..40; the shadow at 30..60
  await expect(page, 'shadow', [[15, 20, 'black'], [35, 20, 'red'], [55, 55, 'black'], [45, 35, 'black'], [5, 5, 'bare'], [70, 70, 'bare']]);
  await page.close();
});

test('a canvas with stretch spreads the corners, and the part crop cuts stays in its own pixels', async () => {
  const page = await open({ width: 1200 });
  const p = await pixels(page, 'wide');
  assert.ok(p.w > 3 * p.h, `drawn wide: ${p.w}x${p.h}`);
  assert.ok(black(p.at(0.1, 0.5)) && black(p.at(0.23, 0.5)), `the black half spreads over 0..25%: ${p.at(0.23, 0.5)}`);
  assert.ok(red(p.at(0.27, 0.5)) && red(p.at(0.45, 0.5)), `the red half over 25..50%: ${p.at(0.45, 0.5)}`);
  assert.ok(bare(p.at(0.6, 0.5)), `nothing past 50%: ${p.at(0.6, 0.5)}`);
  const c = await pixels(page, 'wide-crop');
  // one unit down is h/20 pixels; the 20-pixel part is 20 units, h pixels, wide, at 10% of the width
  const row = Math.floor(c.h / 2);
  const xs = [...Array(c.w).keys()].filter(x => black(c.all[row * c.w + x]!));
  assert.ok(xs.length > 0, 'the part shows');
  const start = xs[0]!, width = xs[xs.length - 1]! - start + 1;
  assert.ok(Math.abs(start - 0.1 * c.w) <= 3, `it starts where the corner spreads to: ${start} of ${c.w}`);
  assert.ok(Math.abs(width - c.h) <= 3, `it keeps its own size, not spread: ${width} pixels, canvas ${c.h} high`);
  await page.close();
});

test('in dark the picture keeps its own colors', async () => {
  const page = await open({ scheme: 'dark' });
  await expect(page, 'stretched', [[25, 50, 'black'], [75, 50, 'red']]);
  await expect(page, 'crop-box', [[50, 50, 'red']]);
  const p = await pixels(page, 'equal');
  assert.ok(p.all.every(c => !red(c)), 'nothing of the picture where it draws nothing');
  await page.close();
});

test('the pointer finds a named picture anywhere in its box, and only where a clip lets it show (event/shape)', async () => {
  const page = await open();
  const click = async (name: string, x: number, y: number) => {
    const svg = svgOf(page, name);
    await svg.scrollIntoViewIfNeeded();
    const r = (await svg.boundingBox())!;
    await page.mouse.click(r.x + (x / 100) * r.width, r.y + (y / 100) * r.height);
    await page.waitForTimeout(100);
    return page.getByText(/^shape /).first().innerText();
  };
  assert.equal(await click('pointer', 30, 50), 'shape pic', 'on the black half');
  assert.equal(await click('pointer', 70, 30), 'shape pic', 'on the red half');
  assert.equal(await click('pointer', 10, 10), 'shape back', 'outside its box');
  assert.equal(await click('pointer-own', 30, 20), 'shape pic', 'inside its own size');
  assert.equal(await click('pointer-own', 30, 50), 'shape back', 'below its own size');
  assert.equal(await click('pointer-own', 70, 20), 'shape back', 'right of its own size');
  assert.equal(await click('pointer-clip', 25, 50), 'shape pic', 'where the clip lets it show');
  assert.equal(await click('pointer-clip', 75, 50), 'shape back', 'where it is clipped away');
  await page.close();
});

test('drawn again with other corners it moves there', async () => {
  const page = await open({ motion: 'no-preference' });
  const seen = svgOf(page, 'moving').evaluate((svg: Element) => new Promise<number[]>(done => {
    const out: number[] = [];
    const start = performance.now();
    const look = (): void => {
      const r = svg.getBoundingClientRect();
      let edge = 0;
      for (let x = 1; x < 100; x += 2) {
        const e = document.elementFromPoint(r.left + (x / 100) * r.width, r.top + r.height / 2);
        if (e && e !== svg && svg.contains(e)) edge = x;
      }
      out.push(edge);
      if (performance.now() - start < 1500) requestAnimationFrame(look); else done(out);
    };
    requestAnimationFrame(look);
  }));
  await page.getByRole('button', { name: 'Slide' }).click();
  const edges = await seen;
  assert.ok(edges.length > 5, `frames: ${edges.length}`);
  assert.ok(edges[edges.length - 1]! >= 97, `it ends at the new box: ${edges[edges.length - 1]}`);
  assert.ok(edges.some(e => e > 23 && e < 95), `some frame shows it between: ${edges.join(' ')}`);
  for (let i = 1; i < edges.length; i++) assert.ok(edges[i]! >= edges[i - 1]! - 2, `it only grows: ${edges.join(' ')}`);
  await page.close();
});

test('another file shows at once', async () => {
  const page = await open({ motion: 'no-preference' });
  await page.getByRole('button', { name: 'Swap' }).click();
  await page.waitForTimeout(150);
  await expect(page, 'swap', [[25, 50, 'blue'], [75, 50, 'blue']]);
  await page.close();
});

test('a drawing with a thousand pictures is drawn', async () => {
  const page = await open();
  assert.equal(await svgOf(page, 'many').locator('image').count(), 1000);
  const p = await pixels(page, 'many');
  const row = Math.floor(p.h / 2);
  const shown = [...Array(p.w).keys()].filter(x => !bare(p.all[row * p.w + x]!)).length;
  assert.ok(shown > 0.9 * p.w, `the pictures cover the canvas: ${shown} of ${p.w}`);
  await page.close();
});

test('the canvas keeps its name for a screen reader, and its pictures add none and no focus stop', async () => {
  const page = await open();
  for (const name of ['stretched', 'crop-own', 'shadow']) {
    assert.equal(await page.getByRole('img', { name, exact: true }).count(), 1, `the canvas "${name}" is named "${name}"`);
  }
  // a canvas the pointer works on is a group or an application, named by its text all the same
  const touched = await page.getByRole('group', { name: 'pointer', exact: true }).count()
    + await page.getByRole('application', { name: 'pointer', exact: true }).count();
  assert.equal(touched, 1, 'the canvas "pointer" keeps its name');
  const inner = await page.evaluate(() => [...document.querySelectorAll('.tb-canvas svg image, .tb-canvas svg svg')]
    .filter(e => e.getAttribute('role') || e.getAttribute('aria-label') || e.getAttribute('tabindex') !== null).length);
  assert.equal(inner, 0, 'no picture has a role, a name or a focus stop of its own');
  const roles = await page.getByRole('img').evaluateAll(els => els.map(e => e.tagName.toLowerCase()));
  assert.ok(!roles.includes('image'), `no picture is read as an image of its own: ${roles.join(' ')}`);
  // tabbing through the page never stops inside a drawing
  const stops: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => { const a = document.activeElement; return a && a.closest('svg') ? a.tagName : ''; }));
  }
  assert.deepEqual(stops.filter(Boolean), [], 'no focus stop inside a drawing');
  await page.close();
});

test('nothing of the pictures reaches outside the canvases', async () => {
  const page = await open();
  const out = await page.evaluate(() => {
    const refs = [...document.querySelectorAll('[href], [src], [srcset]')]
      .filter(e => /pic\.svg|blue\.svg/.test(e.getAttribute('href') ?? e.getAttribute('src') ?? e.getAttribute('srcset') ?? ''))
      .filter(e => !e.closest('.tb-canvas svg'))
      .map(e => e.outerHTML.slice(0, 80));
    const rules = [...document.styleSheets].flatMap(s => { try { return [...s.cssRules].map(r => r.cssText); } catch { return []; } })
      .filter(t => /pic\.svg|blue\.svg|url\(#/.test(t));
    return { refs, rules };
  });
  assert.deepEqual(out.refs, [], 'no element outside a drawing points at a picture');
  assert.deepEqual(out.rules, [], 'no page style for the pictures');
  await page.close();
});

test('no console errors or page errors', () => {
  assert.deepEqual(errors, []);
});
