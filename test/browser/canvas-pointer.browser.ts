// A canvas answers the pointer and the keys, in a built app in headless Chromium: event/offset is in the
// canvas's own space however wide it is drawn, event/shape names the shape under the pointer.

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
  await copyFile(new URL('../fixtures/screens/canvas-pointer.trb', import.meta.url), join(src, 'app.trb'));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas svg circle').waitFor({ state: 'attached', timeout: 5000 });
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** The point of the page at a point of the canvas's 200x100 space. */
async function at(x: number, y: number): Promise<[number, number]> {
  const r = (await page.locator('.tb-canvas.tb-stretch svg').boundingBox())!;
  return [r.x + (x / 200) * r.width, r.y + (y / 100) * r.height];
}

const said = (): Promise<string> => page.locator('p, div, span').filter({ hasText: /^(down|up|key) / }).first().innerText();
const told = async (re: RegExp): Promise<void> => {
  await page.getByText(re).first().waitFor({ timeout: 3000 });
};

test('the canvas is drawn wider than its extent', async () => {
  const r = (await page.locator('.tb-canvas.tb-stretch svg').boundingBox())!;
  assert.ok(r.width > 400, `width ${r.width}`);
});

// the sun has a label over it, with no name: the pointer still finds the sun
test('on-down and on-up tell where the pointer is, in the extent, and the shape under it', async () => {
  const [x, y] = await at(50, 50);
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.tagName, [x, y]), 'text');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await told(/^down 50x50 sun$/);
  await page.mouse.move(...await at(150, 50), { steps: 4 });
  await told(/^150x50 ground true false$/);
  await page.mouse.up();
  await told(/^up 150x50 ground$/);
  assert.match(await said(), /^up 150x50 ground$/);
});

test('a drag goes on outside the canvas', async () => {
  await page.mouse.move(...await at(10, 10));
  await page.mouse.down();
  await told(/^down 10x10 none$/);
  await page.mouse.move(...await at(250, 50), { steps: 4 });
  await told(/^250x50 none true false$/);
  await page.mouse.up();
  await told(/^up 250x50 none$/);
});

test('with all-over, on-over at each move; away? when it leaves', async () => {
  await page.mouse.move(...await at(100, 90), { steps: 3 });
  await told(/^100x90 none false false$/);
  await page.mouse.move(...await at(50, 52), { steps: 3 });
  await told(/^50x52 sun false false$/);
  await page.mouse.move(...await at(100, 300));
  await told(/ false true$/);
});

test('the canvas takes the focus; the arrows go to on-key and do not scroll the page', async () => {
  await page.mouse.move(...await at(190, 95));
  await page.mouse.down();
  await page.mouse.up();
  const focused = await page.evaluate(() => document.activeElement?.classList.contains('tb-canvas'));
  assert.equal(focused, true);
  const before = await page.evaluate(() => scrollY);
  await page.keyboard.press('ArrowDown');
  await told(/^key down$/);
  assert.equal(await page.evaluate(() => scrollY), before);
});

test('a canvas that takes the focus is named by its text, with keys for itself when it has on-key', async () => {
  assert.equal(await page.getByRole('application', { name: 'Pad', exact: true }).count(), 1);
  assert.equal(await page.getByRole('group', { name: 'Tap', exact: true }).count(), 1);
  // the drawing inside is not read a second time
  assert.equal(await page.getByRole('img', { name: 'Pad' }).count(), 0);
});

test('a second finger on the canvas neither ends nor joins the drag of the first', async () => {
  const touch = await browser.newPage({ viewport: { width: 900, height: 700 }, hasTouch: true });
  touch.on('pageerror', e => errors.push(String(e)));
  await touch.goto(`http://localhost:${dev.port}/`);
  await touch.locator('.tb-canvas svg circle').waitFor({ state: 'attached', timeout: 5000 });
  const r = (await touch.locator('.tb-canvas.tb-stretch svg').boundingBox())!;
  const pt = (x: number, y: number, id: number) => ({ x: r.x + (x / 200) * r.width, y: r.y + (y / 100) * r.height, id });
  const cdp = await touch.context().newCDPSession(touch);
  const send = (type: 'touchStart' | 'touchEnd' | 'touchMove', touchPoints: ReturnType<typeof pt>[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const shows = async (re: RegExp): Promise<void> => { await touch.getByText(re).first().waitFor({ timeout: 3000 }); };
  await send('touchStart', [pt(50, 50, 0)]);
  await shows(/^down 50x50 sun$/);
  await send('touchStart', [pt(50, 50, 0), pt(150, 20, 1)]);
  // the points still down: leaving the second out lifts it
  await send('touchMove', [pt(50, 50, 0)]);
  await send('touchMove', [pt(100, 90, 0)]);
  await shows(/^100x90 none true false$/);
  // the second finger told nothing: the first one's press is still what was said
  assert.equal(await touch.getByText(/^(down|up) /).first().innerText(), 'down 50x50 sun');
  await send('touchEnd', []);
  await shows(/^up 100x90 none$/);
  await touch.close();
});

test('no errors on the page', () => assert.deepEqual(errors, []));
