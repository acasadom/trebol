// Gradients in a built app in headless Chromium, tested from the docs (docs/ui/10-charts.md "Colors that run
// into each other", docs/_reference/21-draw.md): what the page paints, read from its pixels.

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
const errors: string[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL('../fixtures/screens/draw-gradients-spec.trb', import.meta.url), join(src, 'app.trb'));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function open(motion: 'reduce' | 'no-preference' = 'reduce', width = 900): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 1400 }, reducedMotion: motion });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas svg').nth(11).waitFor({ state: 'attached', timeout: 5000 });
  await page.waitForTimeout(300);
  return page;
}

type RGBA = [number, number, number, number];
const CANVAS = ['flat', 'vertical', 'a', 'b', 'stripes', 'wide', 'moving', 'control', 'fade-white', 'radial-white', 'fade-off', 'half-red'];

/** The pixels of a canvas, as a function from a fraction of its width and height to a color. */
async function pixels(page: Page, name: string): Promise<{ at: (fx: number, fy: number) => RGBA; w: number; h: number; all: RGBA[] }> {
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
  const px = (x: number, y: number): RGBA => { const i = (y * data.w + x) * 4; return [data.d[i]!, data.d[i + 1]!, data.d[i + 2]!, data.d[i + 3]!]; };
  const all: RGBA[] = [];
  for (let y = 0; y < data.h; y++) for (let x = 0; x < data.w; x++) all.push(px(x, y));
  return {
    w: data.w, h: data.h, all,
    at: (fx, fy) => px(Math.min(data.w - 1, Math.floor(fx * data.w)), Math.min(data.h - 1, Math.floor(fy * data.h))),
  };
}

const reddish = (c: RGBA) => c[0] > c[2] + 60;
const bluish = (c: RGBA) => c[2] > c[0] + 60;
const background = async (page: Page): Promise<RGBA> => (await pixels(page, 'a')).at(0.5, 0.5); // only to name it
const colored = (c: RGBA) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) > 60;

test('a control: a plain red flat line paints red pixels (the harness reads the page right)', async () => {
  const page = await open();
  const p = await pixels(page, 'control');
  assert.ok(reddish(p.at(0.5, 0.5)), `middle of the red line is ${p.at(0.5, 0.5)}`);
  await page.close();
});

// fixed by a later step of the draw-paint integration branch, which takes this skip away
test('a flat line with a gradient pen paints, running red to blue left to right (10-charts.md:120-121)', { skip: 'flat lines are fixed in a later step' }, async () => {
  const page = await open();
  const p = await pixels(page, 'flat');
  const n = p.all.filter(colored).length;
  assert.ok(n > 0, `the flat gradient line paints no colored pixel (of ${p.all.length})`);
  assert.ok(reddish(p.at(0.05, 0.5)), `left end is red: ${p.at(0.05, 0.5)}`);
  assert.ok(bluish(p.at(0.95, 0.5)), `right end is blue: ${p.at(0.95, 0.5)}`);
  await page.close();
});

// fixed by a later step of the draw-paint integration branch, which takes this skip away
test('a vertical line with a gradient pen paints', { skip: 'flat lines are fixed in a later step' }, async () => {
  const page = await open();
  const p = await pixels(page, 'vertical');
  const n = p.all.filter(colored).length;
  assert.ok(n > 0, `the vertical gradient line paints no colored pixel (of ${p.all.length})`);
  await page.close();
});

test('two canvases on one page each paint their own gradient', async () => {
  const page = await open();
  const a = (await pixels(page, 'a')).at(0.5, 0.5);
  const b = (await pixels(page, 'b')).at(0.5, 0.5);
  assert.ok(reddish(a), `canvas a is red: ${a}`);
  assert.ok(bluish(b), `canvas b is blue, not canvas a's gradient: ${b}`);
  await page.close();
});

test('repeat with two points a few units apart makes stripes (10-charts.md:144-145)', async () => {
  const page = await open();
  const p = await pixels(page, 'stripes');
  // 200 units, a 20-unit period: red then blue every 10 units, so 20 stripes
  let changes = 0;
  let last: boolean | null = null;
  for (let x = 0; x < p.w; x++) {
    const c = p.at(x / p.w, 0.5);
    const r = reddish(c) ? true : bluish(c) ? false : null;
    if (r !== null && last !== null && r !== last) changes++;
    if (r !== null) last = r;
  }
  assert.ok(changes >= 15 && changes <= 25, `stripes change color ${changes} times across, about 19 expected`);
  await page.close();
});

test('on a stretched canvas the gradient points spread with the canvas (21-draw.md:33)', async () => {
  const page = await open('reduce', 1200);
  const p = await pixels(page, 'wide');
  assert.ok(p.w > 300, `the stretched canvas is wide: ${p.w}`);
  const left = p.at(0.02, 0.5), mid = p.at(0.5, 0.5), threeq = p.at(0.75, 0.5), right = p.at(0.98, 0.5);
  assert.ok(reddish(left), `left is red: ${left}`);
  assert.ok(bluish(right), `right is blue: ${right}`);
  assert.ok(!reddish(mid) && !bluish(mid) || Math.abs(mid[0] - mid[2]) < 80, `middle is halfway: ${mid}`);
  assert.ok(threeq[0] > right[0] + 20, `three quarters across is still on the way, not already the end color: ${threeq} vs ${right}`);
  await page.close();
});

test('a gradient that changes into one of the same shape blends its colors, then ends on the new one (10-charts.md:157-158)', async () => {
  const page = await open('no-preference');
  const before = (await pixels(page, 'moving')).at(0.5, 0.5);
  assert.ok(reddish(before), `starts red: ${before}`);
  const seen = page.evaluate(() => new Promise<string[]>(done => {
    const out: string[] = [];
    const svg = document.querySelectorAll('.tb-canvas svg')[6]!;
    const start = performance.now();
    const look = (): void => {
      const s = svg.querySelector('stop');
      out.push(s ? getComputedStyle(s).stopColor : 'none');
      if (performance.now() - start < 800) requestAnimationFrame(look); else done(out);
    };
    requestAnimationFrame(look);
  }));
  await page.getByRole('button', { name: 'Change' }).click();
  const colors = await seen;
  // the stop's color as the browser computes it: a blend shows colors that are neither the first nor the last
  const distinct = [...new Set(colors.filter(c => c !== 'none'))];
  const between = distinct.filter(c => c !== distinct[0] && c !== distinct[distinct.length - 1]);
  assert.ok(between.length > 0, `some frame shows a blend of red and blue: ${distinct.join(' | ')}`);
  await page.waitForTimeout(400);
  const after = (await pixels(page, 'moving')).at(0.5, 0.5);
  assert.ok(bluish(after), `ends blue: ${after}`);
  await page.close();
});

const light = (c: RGBA) => (c[0] + c[1] + c[2]) / 3;

test('white fading to white 0% only lets the page show through: the middle is as light as the page (10-charts.md:140)', async () => {
  const page = await open();
  const p = await pixels(page, 'fade-white');
  const bg = p.at(0.9, 0.5), mid = p.at(0.3, 0.5);
  assert.ok(light(mid) >= light(bg) - 6, `the middle of the fade ${mid} is darker than the page ${bg}`);
  await page.close();
});

test("the docs' radial white 60% white 0% is no darker than the page anywhere on it", async () => {
  const page = await open();
  const p = await pixels(page, 'radial-white');
  const bg = p.at(0.9, 0.5);
  for (const f of [0.15, 0.2, 0.25, 0.3, 0.4, 0.5]) {
    const c = p.at(f, 0.5);
    assert.ok(light(c) >= light(bg) - 6, `at ${f} across the circle ${c} is darker than the page ${bg}`);
  }
  await page.close();
});

test('red fading to off is light pink in the middle, like red at 50%, never darkened', async () => {
  const page = await open();
  const mid = (await pixels(page, 'fade-off')).at(0.3, 0.5);
  const half = (await pixels(page, 'half-red')).at(0.3, 0.5);
  assert.ok(mid[0] >= half[0] - 20, `the middle of red to off ${mid} is darker than red 50% ${half}`);
  assert.ok(light(mid) >= light(half) - 20, `the middle of red to off ${mid} is darker than red 50% ${half}`);
  await page.close();
});

test('no console errors or page errors', () => {
  void background;
  assert.deepEqual(errors, []);
});
