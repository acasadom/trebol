// Shadows in a built app in headless Chromium, tested from the docs (docs/ui/10-charts.md "Light and shadow",
// docs/_reference/21-draw.md "shadow"): what the page paints, read from its pixels.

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
  await copyFile(new URL('../fixtures/screens/draw-shadow-spec.trb', import.meta.url), join(src, 'app.trb'));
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

const CANVAS = ['offset', 'inset', 'off', 'zero', 'rotated', 'scaled', 'wide', 'line', 'text', 'text-plain',
  'translated', 'shrunk', 'hidden', 'moving', 'twin-a', 'twin-b', 'jump', 'blurred', 'grown', 'smaller', 'control',
  'translated-plain', 'shrunk-plain'];

async function open(motion: 'reduce' | 'no-preference' = 'reduce', width = 900): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 1400 }, reducedMotion: motion });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas svg').nth(CANVAS.length - 1).waitFor({ state: 'attached', timeout: 5000 });
  await page.waitForTimeout(300);
  return page;
}

type RGBA = [number, number, number, number];
interface Pixels { at: (fx: number, fy: number) => RGBA; px: (x: number, y: number) => RGBA; w: number; h: number; all: RGBA[] }

/** The pixels of a canvas, as a function from a fraction of its width and height to a color. */
async function pixels(page: Page, name: string): Promise<Pixels> {
  const svg = page.locator('.tb-canvas svg').nth(CANVAS.indexOf(name));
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
    x = Math.max(0, Math.min(data.w - 1, Math.round(x))); y = Math.max(0, Math.min(data.h - 1, Math.round(y)));
    const i = (y * data.w + x) * 4; return [data.d[i]!, data.d[i + 1]!, data.d[i + 2]!, data.d[i + 3]!];
  };
  const all: RGBA[] = [];
  for (let y = 0; y < data.h; y++) for (let x = 0; x < data.w; x++) all.push(px(x, y));
  return {
    w: data.w, h: data.h, all, px,
    at: (fx, fy) => px(Math.min(data.w - 1, Math.floor(fx * data.w)), Math.min(data.h - 1, Math.floor(fy * data.h))),
  };
}

const light = (c: RGBA) => (c[0] + c[1] + c[2]) / 3;
const dark = (c: RGBA) => light(c) < 70;
const reddish = (c: RGBA) => c[0] > 150 && c[0] > c[1] + 80 && c[0] > c[2] + 80;
const bluish = (c: RGBA) => c[2] > c[0] + 60 && c[2] > c[1] + 30;
const yellowish = (c: RGBA) => c[0] > 150 && c[1] > 150 && c[2] < 120;

test('a control: a plain red box paints red pixels and the page around it is light (the harness reads the page right)', async () => {
  const page = await open();
  const p = await pixels(page, 'control');
  assert.ok(reddish(p.at(0.4, 0.4)), `the box is red: ${p.at(0.4, 0.4)}`);
  assert.ok(!dark(p.at(0.7, 0.7)), `the page beside it is not dark: ${p.at(0.7, 0.7)}`);
  await page.close();
});

test('a shadow falls where its offset says, and not on the other side (21-draw.md shadow)', async () => {
  const page = await open();
  const p = await pixels(page, 'offset');
  // box 20..60, shadow 20x20 black 100%: dark at 60..80 below right, nothing above left
  assert.ok(reddish(p.at(0.4, 0.4)), `the shape stays on top of its shadow: ${p.at(0.4, 0.4)}`);
  assert.ok(dark(p.at(0.7, 0.7)), `below right, where the shadow falls, it is dark: ${p.at(0.7, 0.7)}`);
  assert.ok(dark(p.at(0.5, 0.7)), `under the shape's bottom edge it is dark: ${p.at(0.5, 0.7)}`);
  assert.ok(!dark(p.at(0.15, 0.15)), `above left it is not: ${p.at(0.15, 0.15)}`);
  assert.ok(!dark(p.at(0.9, 0.9)), `past the shadow's end it is not: ${p.at(0.9, 0.9)}`);
  assert.ok(!dark(p.at(0.7, 0.3)), `beside the shape where no shadow falls it is not: ${p.at(0.7, 0.3)}`);
  await page.close();
});

test('inset casts the shadow inside the shape, over it, at the edge the offset comes from', async () => {
  const page = await open();
  const p = await pixels(page, 'inset');
  // box 10..90 yellow, inset 8x8: dark in the band 10..18 along the top and left inside the box
  assert.ok(dark(p.at(0.14, 0.5)), `inside the left edge it is dark: ${p.at(0.14, 0.5)}`);
  assert.ok(dark(p.at(0.5, 0.14)), `inside the top edge it is dark: ${p.at(0.5, 0.14)}`);
  assert.ok(yellowish(p.at(0.5, 0.5)), `the middle of the shape keeps its fill: ${p.at(0.5, 0.5)}`);
  assert.ok(yellowish(p.at(0.86, 0.5)), `inside the right edge it keeps its fill: ${p.at(0.86, 0.5)}`);
  assert.ok(!dark(p.at(0.05, 0.5)) && !dark(p.at(0.95, 0.95)), `nothing dark outside the shape: ${p.at(0.05, 0.5)} ${p.at(0.95, 0.95)}`);
  await page.close();
});

test('off as the color, or 0%, casts a shadow that shows nothing', async () => {
  const page = await open();
  for (const name of ['off', 'zero']) {
    const p = await pixels(page, name);
    assert.ok(reddish(p.at(0.4, 0.4)), `${name}: the shape is drawn: ${p.at(0.4, 0.4)}`);
    assert.ok(!dark(p.at(0.7, 0.7)), `${name}: no shadow where it would fall: ${p.at(0.7, 0.7)}`);
    const ctl = await pixels(page, 'control');
    const a = p.at(0.7, 0.7), b = ctl.at(0.7, 0.7);
    assert.ok(Math.abs(light(a) - light(b)) < 8, `${name}: where it would fall is as light as with no shadow: ${a} vs ${b}`);
  }
  await page.close();
});

test('a rotated shape\'s shadow turns with it: an offset to the right falls downward under rotate 90', async () => {
  const page = await open();
  const p = await pixels(page, 'rotated');
  // rotate 90 around 40x40: box 20..60 maps onto itself; offset 30x0 turns into 0x30, so the shadow is at y 60..90
  assert.ok(reddish(p.at(0.4, 0.4)), `the shape: ${p.at(0.4, 0.4)}`);
  assert.ok(dark(p.at(0.4, 0.8)), `below the shape it is dark: ${p.at(0.4, 0.8)}`);
  assert.ok(!dark(p.at(0.8, 0.4)), `to its right (the unturned offset) it is not: ${p.at(0.8, 0.4)}`);
  await page.close();
});

test('a scaled shape\'s shadow grows with it: scale 2 doubles the offset', async () => {
  const page = await open();
  const p = await pixels(page, 'scaled');
  // box 10..30 scaled to 20..60; offset 10x10 scaled to 20x20, so the shadow reaches 80; unscaled it would end at 70
  assert.ok(reddish(p.at(0.4, 0.4)), `the shape: ${p.at(0.4, 0.4)}`);
  assert.ok(dark(p.at(0.76, 0.76)), `the shadow reaches 76 (scaled offset): ${p.at(0.76, 0.76)}`);
  assert.ok(!dark(p.at(0.86, 0.86)), `and not past 80: ${p.at(0.86, 0.86)}`);
  await page.close();
});

test('a canvas drawn wider than its size spreads the shape but not the shadow\'s offset', async () => {
  const page = await open('reduce', 1200);
  const p = await pixels(page, 'wide');
  assert.ok(p.w > 500, `the stretched canvas is wide: ${p.w}`);
  const s = p.w / 100; // pixels per unit across
  const k = p.h / 40;  // pixels per unit of the drawing's own space
  assert.ok(s > k * 3, `it is drawn much wider than its size (${s} vs ${k})`);
  const y = 20 * k;
  const right = 30 * s; // the right edge of the box, spread
  assert.ok(reddish(p.px(20 * s, y)), `the box is spread to the middle of 10..30: ${p.px(20 * s, y)}`);
  assert.ok(dark(p.px(right + 5 * k, y)), `just past the box, within 10 units, it is dark: ${p.px(right + 5 * k, y)}`);
  assert.ok(!dark(p.px(right + 10 * k + 12, y)), `past 10 units of the drawing's own space it is not: ${p.px(right + 10 * k + 12, y)}`);
  assert.ok(!dark(p.px(right + 5 * s, y)), `a stretched offset would reach here; it does not: ${p.px(right + 5 * s, y)}`);
  await page.close();
});

test('a line casts a shadow too', async () => {
  const page = await open();
  const p = await pixels(page, 'line');
  // line at y 10, width 4; shadow 0x10 lies on y 20
  assert.ok(reddish(p.at(0.5, 0.25)), `the line: ${p.at(0.5, 0.25)}`);
  assert.ok(dark(p.at(0.5, 0.5)), `its shadow, 10 below: ${p.at(0.5, 0.5)}`);
  assert.ok(!dark(p.at(0.5, 0.05)) && !dark(p.at(0.5, 0.8)), `nothing dark above it or far below: ${p.at(0.5, 0.05)} ${p.at(0.5, 0.8)}`);
  await page.close();
});

test('text casts a shadow too', async () => {
  const page = await open();
  const withShadow = (await pixels(page, 'text')).all.filter(dark).length;
  const without = (await pixels(page, 'text-plain')).all.filter(dark).length;
  const red = (await pixels(page, 'text')).all.filter(reddish).length;
  assert.ok(red > 20, `the text is drawn in red: ${red} red pixels`);
  assert.ok(withShadow > 20, `the text with a shadow paints dark pixels: ${withShadow}`);
  assert.ok(withShadow > without + 20, `more dark pixels than the same text with none: ${withShadow} vs ${without}`);
  await page.close();
});

test('translate moves the shape and its shadow together, and neither is cut off', async () => {
  const page = await open();
  const ctl = await pixels(page, 'translated-plain');
  assert.ok(reddish(ctl.at(0.25, 0.25)), `control: with no shadow the translated shape is drawn: ${ctl.at(0.25, 0.25)}`);
  const p = await pixels(page, 'translated');
  // translate 300x300, box -290..-250 is at 10..50 on the canvas; shadow 20x20 lies at 30..70
  assert.ok(reddish(p.at(0.25, 0.25)), `the translated shape is drawn: ${p.at(0.25, 0.25)}`);
  assert.ok(dark(p.at(0.6, 0.6)), `its shadow, 20 further: ${p.at(0.6, 0.6)}`);
  assert.ok(!dark(p.at(0.85, 0.85)), `nothing past it: ${p.at(0.85, 0.85)}`);
  await page.close();
});

test('a shape scaled down from a big one is drawn whole, and its shadow shrinks with it', async () => {
  const page = await open();
  const ctl = await pixels(page, 'shrunk-plain');
  assert.ok(reddish(ctl.at(0.55, 0.55)), `control: with no shadow the whole shape is drawn: ${ctl.at(0.55, 0.55)}`);
  const p = await pixels(page, 'shrunk');
  // scale 0.25: box 0..240 shows at 0..60; shadow 40x40 shows as 10x10, at 10..70
  assert.ok(reddish(p.at(0.1, 0.1)), `the top left of the shape: ${p.at(0.1, 0.1)}`);
  assert.ok(reddish(p.at(0.55, 0.55)), `the bottom right of the shape is drawn too: ${p.at(0.55, 0.55)}`);
  assert.ok(dark(p.at(0.65, 0.65)), `its shadow, offset by 10 on the canvas: ${p.at(0.65, 0.65)}`);
  assert.ok(!dark(p.at(0.8, 0.8)), `and not by 40: ${p.at(0.8, 0.8)}`);
  await page.close();
});

test('a canvas shown after being hidden casts its shadow', async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Show' }).click();
  await page.waitForTimeout(500);
  const p = await pixels(page, 'hidden');
  assert.ok(reddish(p.at(0.4, 0.4)), `the shape: ${p.at(0.4, 0.4)}`);
  assert.ok(dark(p.at(0.7, 0.7)), `its shadow: ${p.at(0.7, 0.7)}`);
  await page.close();
});

test('two canvases on one page each cast their own shadow', async () => {
  const page = await open();
  const a = (await pixels(page, 'twin-a')).at(0.7, 0.7);
  const b = (await pixels(page, 'twin-b')).at(0.7, 0.7);
  assert.ok(reddish(a), `canvas a's shadow is red: ${a}`);
  assert.ok(bluish(b), `canvas b's shadow is blue, not canvas a's: ${b}`);
  await page.close();
});

test('blur spreads the shadow past its edge, softly', async () => {
  const page = await open();
  const p = await pixels(page, 'blurred');
  const sharp = await pixels(page, 'offset');
  // a huge blur spreads it thin: nowhere is it as dark as the sharp shadow, yet some of it shows
  const a = p.at(0.7, 0.7), b = sharp.at(0.7, 0.7);
  assert.ok(light(a) > light(b) + 40, `blurred is lighter than sharp where the shadow falls: ${a} vs ${b}`);
  assert.ok(reddish(p.at(0.4, 0.4)), `the shape stays sharp and on top: ${p.at(0.4, 0.4)}`);
  await page.close();
});

test('spread grows the shadow past the shape, and less than 0 makes it smaller', async () => {
  const page = await open();
  const g = await pixels(page, 'grown');
  // box 30..70, spread 10: dark from 20 to 80
  assert.ok(dark(g.at(0.25, 0.5)) && dark(g.at(0.75, 0.5)), `a dark ring around the shape: ${g.at(0.25, 0.5)} ${g.at(0.75, 0.5)}`);
  assert.ok(!dark(g.at(0.15, 0.5)), `not past 10 units: ${g.at(0.15, 0.5)}`);
  const s = await pixels(page, 'smaller');
  // box 10..50 x 30..70, offset 40x0, spread -10: dark only in 60..80 x 40..60
  assert.ok(dark(s.at(0.7, 0.5)), `the middle of the smaller shadow: ${s.at(0.7, 0.5)}`);
  assert.ok(!dark(s.at(0.85, 0.5)), `not out to the shape's size on the right: ${s.at(0.85, 0.5)}`);
  assert.ok(!dark(s.at(0.7, 0.35)), `nor at the top: ${s.at(0.7, 0.35)}`);
  assert.ok(!dark(s.at(0.55, 0.5)), `nor at the left: ${s.at(0.55, 0.5)}`);
  await page.close();
});

test('a shadow fading in from off is never darker than where it ends (10-charts.md: a color that was off fades)', async () => {
  const page = await open('no-preference');
  // the end: red, a third of it showing, over the page; every frame between must be lighter or the same
  const seen = page.evaluate(() => new Promise<{ c: string; o: string }[]>(done => {
    const out: { c: string; o: string }[] = [];
    const svg = document.querySelectorAll('.tb-canvas svg')[13]!;
    const start = performance.now();
    const look = (): void => {
      const f = svg.querySelector('feFlood');
      if (f) { const st = getComputedStyle(f); out.push({ c: st.floodColor, o: st.floodOpacity }); }
      if (performance.now() - start < 900) requestAnimationFrame(look); else done(out);
    };
    requestAnimationFrame(look);
  }));
  await page.getByRole('button', { name: 'Change' }).click();
  const frames = await seen;
  // the color of the shadow over white, as the browser paints a color at an opacity
  const over = await page.evaluate((fs: { c: string; o: string }[]) => fs.map(f => {
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const x = c.getContext('2d')!;
    x.fillStyle = '#fff'; x.fillRect(0, 0, 1, 1);
    x.globalAlpha = Number(f.o); x.fillStyle = f.c; x.fillRect(0, 0, 1, 1);
    const d = x.getImageData(0, 0, 1, 1).data;
    return [d[0]!, d[1]!, d[2]!];
  }), frames);
  assert.ok(over.length > 3, `frames were seen: ${over.length}`);
  const end = over[over.length - 1]!;
  const lum = (c: number[]) => (c[0]! + c[1]! + c[2]!) / 3;
  const between = over.filter(c => lum(c) < 250 && Math.abs(lum(c) - lum(end)) > 3);
  assert.ok(between.length > 0, `the drawing of the same shape moves: some frame is between nothing and the end ${end}`);
  for (let i = 0; i < over.length; i++) {
    assert.ok(lum(over[i]!) >= lum(end) - 6,
      `frame ${i} (${frames[i]!.c} at ${frames[i]!.o}) paints ${over[i]} over white, darker than the end ${end}`);
  }
  await page.close();
});

test('with less motion asked for, a changed shadow shows at once', async () => {
  const page = await open('reduce');
  await page.getByRole('button', { name: 'Jump' }).click();
  await page.waitForTimeout(60);
  const p = await pixels(page, 'jump');
  assert.ok(dark(p.at(0.7, 0.7)), `the shadow is already where the new drawing puts it: ${p.at(0.7, 0.7)}`);
  await page.close();
});

test('a canvas with shadows keeps its name for a screen reader', async () => {
  const page = await open();
  for (const name of ['offset', 'inset', 'text']) {
    const n = await page.getByRole('img', { name, exact: true }).count();
    assert.equal(n, 1, `the canvas "${name}" is an image named "${name}" for a screen reader`);
  }
  await page.close();
});

test('no console errors or page errors', () => {
  assert.deepEqual(errors, []);
});
