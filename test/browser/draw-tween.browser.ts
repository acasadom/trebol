// A canvas whose drawing changes into one of the same shape moves there over the theme's time, in a built app
// in headless Chromium; a drawing of another shape, a drag, or a user who asks for less motion draws it at once.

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
  await copyFile(new URL('../fixtures/screens/draw-tween.trb', import.meta.url), join(src, 'app.trb'));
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

async function open(motion: 'reduce' | 'no-preference'): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, reducedMotion: motion });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-canvas svg circle').first().waitFor({ state: 'attached', timeout: 5000 });
  return page;
}

const dial = (page: Page) => page.locator('.tb-canvas svg').first();

/** The radius of the dial's circle at each frame for a while, from now. */
async function radii(page: Page, ms: number): Promise<number[]> {
  return page.evaluate(ms => new Promise<number[]>(done => {
    const out: number[] = [];
    const start = performance.now();
    const look = (): void => {
      const c = document.querySelector('.tb-canvas svg circle');
      out.push(Number(c?.getAttribute('r')));
      if (performance.now() - start < ms) requestAnimationFrame(look);
      else done(out);
    };
    requestAnimationFrame(look);
  }), ms);
}

test('a drawing of the same shape moves to the new one, through the numbers between', async () => {
  const page = await open('no-preference');
  const node = await dial(page).locator('circle').elementHandle();
  await page.getByRole('button', { name: 'Big' }).click();
  const seen = await radii(page, 600);
  assert.ok(seen.some(r => r > 10.5 && r < 39.5), `radii ${seen.join(' ')}`);
  assert.equal(seen.at(-1), 40);
  // it moved the circle that was there: the same node, changed in place
  assert.ok(await node!.evaluate(n => n.isConnected));
  // the text, which cannot move, is the new one
  assert.equal(await dial(page).locator('text').textContent(), 'r 40');
  await page.close();
});

test('a change of color blends from the old to the new', async () => {
  const page = await open('no-preference');
  await page.getByRole('button', { name: 'Red' }).click();
  const fills = await page.evaluate(() => new Promise<string[]>(done => {
    const out: string[] = [];
    const start = performance.now();
    const look = (): void => {
      out.push(document.querySelector('.tb-canvas svg circle')!.getAttribute('fill')!);
      if (performance.now() - start < 600) requestAnimationFrame(look);
      else done(out);
    };
    requestAnimationFrame(look);
  }));
  assert.ok(fills.some(f => f.startsWith('color-mix(in oklch, var(--tb-c-red)')), fills.join(' | '));
  assert.equal(fills.at(-1), 'var(--tb-c-red)');
  await page.close();
});

test('a change while it moves starts from what shows', async () => {
  const page = await open('no-preference');
  // in the page, frame by frame: a fixed wait from outside may land after the move ends on a busy machine
  const mid = await page.evaluate(() => new Promise<number>(done => {
    const button = (name: string): HTMLElement =>
      [...document.querySelectorAll<HTMLElement>('button')].find(b => b.textContent?.trim() === name)!;
    const r = (): number => Number(document.querySelector('.tb-canvas svg circle')?.getAttribute('r'));
    button('Big').click();
    const look = (): void => {
      const now = r();
      if (now > 12) { button('Small').click(); done(now); } else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }));
  assert.ok(mid > 10 && mid < 40, `r ${mid}`);
  const seen = await radii(page, 600);
  // it turns back before it gets to 40, and does not jump back to 10: it goes down from where it was
  assert.ok(seen.every(r => r < 39.5), `radii ${seen.join(' ')} from ${mid}`);
  assert.ok(seen[0]! >= mid - 0.5, `radii ${seen.join(' ')} from ${mid}`);
  assert.equal(seen.at(-1), 10);
  await page.close();
});

test('a drawing of another shape is drawn at once', async () => {
  const page = await open('no-preference');
  await page.getByRole('button', { name: 'Square' }).click();
  await dial(page).locator('rect').waitFor({ state: 'attached', timeout: 1000 });
  assert.equal(await dial(page).locator('circle').count(), 0);
  await page.close();
});

test('what is dragged stays under the pointer', async () => {
  const page = await open('no-preference');
  const pad = page.locator('.tb-canvas svg').nth(1);
  const r = (await pad.boundingBox())!;
  const x = (u: number): number => r.x + (u / 200) * r.width;
  const y = r.y + r.height / 2;
  await page.mouse.move(x(20), y);
  await page.mouse.down();
  await page.mouse.move(x(150), y, { steps: 4 });
  await page.waitForTimeout(50);
  const cx = Number(await pad.locator('circle').getAttribute('cx'));
  assert.ok(Math.abs(cx - 150) < 2, `cx ${cx}`);
  await page.mouse.up();
  await page.close();
});

test('a user who asks for less motion sees the new drawing at once', async () => {
  const page = await open('reduce');
  await page.getByRole('button', { name: 'Big' }).click();
  const seen = await radii(page, 200);
  // the click is told a frame or so later: 10 until then, and then 40, nothing between
  assert.ok(seen.every(r => r === 10 || r === 40), `radii ${seen.join(' ')}`);
  assert.equal(seen.at(-1), 40);
  await page.close();
});

test('a move ends on the very drawing a user who asks for less motion sees: what the new one leaves out is gone', async () => {
  const end = async (motion: 'reduce' | 'no-preference', first: string, then: string): Promise<string> => {
    const page = await open(motion);
    await page.getByRole('button', { name: first }).click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: then }).click();
    await radii(page, 500);
    const html = await dial(page).innerHTML();
    await page.close();
    return html;
  };
  for (const [first, then] of [['Repeat', 'Padded'], ['Focus', 'Centre']]) {
    const moved = await end('no-preference', first!, then!);
    assert.equal(moved, await end('reduce', first!, then!), `${first} then ${then}`);
    assert.ok(!/spreadMethod|fx=|fy=/.test(moved), `${first} then ${then}: ${moved}`);
  }
});

test('no errors in the console', () => {
  assert.deepEqual(errors, []);
});
