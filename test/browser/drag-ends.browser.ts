// A drag ends however the pointer goes, in headless Chromium against a real `trebol dev` server: an orbit, the
// handle of a grid with `resize` and the grip of the dev tools each stop following the pointer when their capture
// is lost or the button comes up where they never hear it, so a later move with no button changes nothing.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { startDev, type Dev } from '../../tools/dev.ts';

const APP = `Trebol [title: "Drags"]

view [
    map: orbit small [
        focus a
        nodes [a "Alpha" [primary] b "Beta" [accent] c "Gamma" [teal]]
        edges [a b "Has" a c "Has"]
    ] [picked/text: join "Picked " map/value]
    picked: text "Picked none"
    text "Below the orbit"
    grid [small 1] resize [
        panel "Left" [text "One"]
        panel "Right" [text "Two"]
    ]
    text "Below the grid"
    panel reorder [
        text "Row one"
        text "Row two"
        text "Row three"
    ] on-reorder [moved/text: "Moved"]
    moved: text "Not moved"
    button "Grow" [map/data: [
        focus a
        nodes [a "Alpha" [primary] b "Beta" [accent] c "Gamma" [teal] d "Delta" [teal]]
        edges [a b "Has" a c "Has" a d "Has"]
    ]]
]
`;

let dir = '';
let dev: Dev;
let browser: Browser;
let page: Page;
const errors: string[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-drags-'));
  await writeFile(join(dir, 'app.trb'), APP);
  dev = await startDev({ root: dir, port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.locator('.tb-orbit svg').waitFor();
  await page.locator('.tb-grid-handle').waitFor();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const camera = (): Promise<string | null> => page.locator('.tb-orbit svg > g').first().getAttribute('transform');

/** The camera once it rests: a fit after a change moves it for a while. */
async function restingCamera(): Promise<string | null> {
  let last = await camera();
  for (let i = 0; i < 50; i++) {
    await page.waitForTimeout(100);
    const now = await camera();
    if (now === last) return now;
    last = now;
  }
  assert.fail('the camera never rests');
}

async function centre(selector: string): Promise<{ x: number; y: number; w: number; h: number }> {
  const b = await page.locator(selector).first().boundingBox();
  assert.ok(b, `${selector} is on the page`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height };
}

/** Takes away the capture an element holds, as the page or the browser can: its release never reaches it. */
const loseCapture = (selector: string): Promise<void> => page.evaluate(sel => {
  const node = document.querySelector(sel)!;
  // pointer 1 is the mouse in Chromium
  if (node.hasPointerCapture(1)) node.releasePointerCapture(1);
}, selector);

test('an orbit whose capture is lost pans no more when the pointer moves with no button', async () => {
  const o = await centre('.tb-orbit svg');
  await page.mouse.move(o.x, o.y);
  await page.mouse.down();
  await page.mouse.move(o.x + 30, o.y + 10, { steps: 4 });
  assert.equal(await page.locator('.tb-orbit svg.tb-orbit-panning').count(), 1, 'the drag pans');
  await loseCapture('.tb-orbit svg');
  const below = await centre('text=Below the grid');
  await page.mouse.move(below.x, below.y);
  await page.mouse.up();
  assert.equal(await page.locator('.tb-orbit svg.tb-orbit-panning').count(), 0, 'losing the capture ends the drag');
  const before = await restingCamera();
  await page.mouse.move(o.x - 20, o.y - 20, { steps: 4 });
  await page.mouse.move(o.x + 40, o.y + 20, { steps: 4 });
  assert.equal(await camera(), before, 'a move with no button leaves the camera');
});

test('an orbit pressed and released outside it, before the drag took the pointer, pans no more', async () => {
  const o = await centre('.tb-orbit svg');
  // a press and a move too short to start a pan; the button comes up outside the orbit
  await page.mouse.move(o.x, o.y);
  await page.mouse.down();
  await page.mouse.move(o.x + 2, o.y + 1);
  const below = await centre('text=Below the grid');
  await page.mouse.move(below.x, below.y);
  await page.mouse.up();
  const before = await restingCamera();
  await page.mouse.move(o.x, o.y, { steps: 2 });
  await page.mouse.move(o.x + 60, o.y + 30, { steps: 6 });
  assert.equal(await camera(), before, 'hovering the orbit leaves the camera');
  assert.equal(await page.locator('.tb-orbit svg.tb-orbit-panning').count(), 0);
});

/** A page with a touch screen, and a finger moved on it as a real one is, through the browser's own input. */
async function touchPage(): Promise<{ t: Page; finger: (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) => Promise<void> }> {
  const t = await browser.newPage({ viewport: { width: 1000, height: 900 }, hasTouch: true });
  t.on('pageerror', e => errors.push(String(e)));
  await t.goto(`http://localhost:${dev.port}/`);
  await t.locator('.tb-orbit-node').first().waitFor();
  // the bubbles are born: a finger can land on one
  await t.waitForFunction(() => [...document.querySelectorAll<SVGGElement>('.tb-orbit-node')].every(n => n.style.opacity === '1'));
  // the finger's pointer, to take its capture away
  await t.evaluate(() => {
    document.querySelector('.tb-orbit svg')!.addEventListener('pointerdown', e => {
      (window as unknown as { finger: number }).finger = (e as PointerEvent).pointerId;
    });

  });
  const cdp = await t.context().newCDPSession(t);
  const finger = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  };
  return { t, finger };
}

const panX = (t: Page): Promise<number> => t.locator('.tb-orbit svg > g').first().getAttribute('transform')
  .then(v => Number(/translate\(([-\d.]+)/.exec(v ?? '')![1]));

const scaleOf = (t: Page): Promise<number> => t.locator('.tb-orbit svg > g').first().getAttribute('transform')
  .then(v => Number(/scale\(([-\d.e]+)/.exec(v ?? '')![1]));

async function restingX(t: Page): Promise<number> {
  let last = await panX(t);
  for (let i = 0; i < 50; i++) {
    await t.waitForTimeout(100);
    const now = await panX(t);
    if (now === last) return now;
    last = now;
  }
  assert.fail('the camera never rests');
}

/** Where a finger starts: on a neighbour's circle, on its name under the circle, or on the orbit's background. */
async function startOn(t: Page, on: 'circle' | 'title' | 'background'): Promise<{ x: number; y: number }> {
  await restingX(t);
  const at = await t.evaluate(where => {
    const svg = document.querySelector('.tb-orbit svg')!;
    const r = svg.getBoundingClientRect();
    if (where === 'background') return { x: r.left + 12, y: r.top + 12 };
    // a neighbour, whose press would pick it
    const node = [...document.querySelectorAll('.tb-orbit-node')].find(n => n.querySelector('title')?.textContent?.startsWith('Gamma'))!;
    const b = node.querySelector(where === 'circle' ? 'circle.tb-orbit-body' : 'text.tb-orbit-title')!.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: where === 'circle' ? b.top + b.height * 0.2 : b.top + b.height / 2 };
  }, on);
  const hit = await t.evaluate(({ x, y }) => {
    const e = document.elementFromPoint(x, y);
    return e?.closest('text') ? 'title' : e?.localName ?? '';
  }, at);
  assert.equal(hit, on === 'background' ? 'svg' : on, `the finger starts on the ${on}`);
  return at;
}

for (const on of ['circle', 'title', 'background'] as const) {
  test(`a finger dragged from the ${on} of an orbit pans as far as it goes`, async () => {
    const { t, finger } = await touchPage();
    const p = await startOn(t, on);
    await finger('touchStart', p.x, p.y);
    const from = await panX(t);
    const seen: number[] = [];
    for (let d = 20; d <= 100; d += 20) {
      await finger('touchMove', p.x + d, p.y);
      // Chromium hands a touch move to the page with the next frame
      await t.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      seen.push(await panX(t) - from);
    }
    await finger('touchEnd');
    await t.close();
    // once past the few pixels a press may wander, the camera is as far as the finger, the first ones included
    assert.deepEqual(seen.map(Math.round), [20, 40, 60, 80, 100], `the camera followed the finger: ${seen.join(', ')}`);
  });
}

test('a finger on an orbit whose capture is lost pans no more', async () => {
  const { t, finger } = await touchPage();
  const p = await startOn(t, 'circle');
  await finger('touchStart', p.x, p.y);
  for (let d = 20; d <= 60; d += 20) await finger('touchMove', p.x + d, p.y);
  assert.equal(await t.locator('.tb-orbit svg.tb-orbit-panning').count(), 1, 'the finger pans');
  await t.waitForFunction(() => document.querySelector('.tb-orbit svg')!.hasPointerCapture((window as unknown as { finger: number }).finger));
  await t.evaluate(() => {
    document.querySelector('.tb-orbit svg')!.releasePointerCapture((window as unknown as { finger: number }).finger);
  });
  await finger('touchMove', p.x + 70, p.y);
  assert.equal(await t.locator('.tb-orbit svg.tb-orbit-panning').count(), 0, 'losing the capture ends the drag');
  const x = await panX(t);
  await finger('touchMove', p.x + 120, p.y);
  await finger('touchMove', p.x + 160, p.y);
  const after = await panX(t);
  await finger('touchEnd');
  await t.close();
  assert.equal(after, x, 'the finger moves the camera no more');
});

/** A page whose clock stands still unless the test moves it: a glide stays where the test leaves it. */
async function stillPage(): Promise<Page> {
  const t = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  t.on('pageerror', e => errors.push(String(e)));
  await t.clock.install();
  await t.goto(`http://localhost:${dev.port}/`);
  await t.locator('.tb-orbit-node').first().waitFor();
  return t;
}

/** Where the camera is before and after the mouse drags `d` pixels across the orbit's background in `steps` moves. */
async function panBy(t: Page, d: number, steps: number): Promise<{ from: number; to: number }> {
  const r = (await t.locator('.tb-orbit svg').boundingBox())!;
  const at = { x: r.x + 12, y: r.y + 12 };
  await t.mouse.move(at.x, at.y);
  const from = await panX(t);
  await t.mouse.down();
  await t.mouse.move(at.x + d, at.y, { steps });
  const to = await panX(t);
  await t.mouse.up();
  return { from, to };
}

for (const steps of [1, 2, 5]) {
  test(`a drag of 100 pixels in ${steps} move${steps === 1 ? '' : 's'} pans the orbit 100 pixels`, async () => {
    const t = await stillPage();
    await t.clock.runFor(3000);
    const { from, to } = await panBy(t, 100, steps);
    await t.close();
    assert.equal(Math.round(to - from), 100);
  });

  test(`a drag of 100 pixels in ${steps} move${steps === 1 ? '' : 's'} while the orbit glides pans it 100 pixels`, async () => {
    const t = await stillPage();
    // halfway through the glide that fits the first bubbles
    await t.clock.runFor(300);
    const { from, to } = await panBy(t, 100, steps);
    await t.clock.runFor(3000);
    const x = await panX(t);
    await t.close();
    assert.equal(Math.round(to - from), 100, 'the camera went as far as the mouse');
    assert.equal(x, to, 'the glide did not take it back');
  });
}

test('a change while the hand holds the orbit leaves the camera where the hand puts it', async () => {
  const t = await stillPage();
  await t.clock.runFor(3000);
  const r = (await t.locator('.tb-orbit svg').boundingBox())!;
  const at = { x: r.x + 12, y: r.y + 12 };
  await t.mouse.move(at.x, at.y);
  const from = await panX(t);
  await t.mouse.down();
  await t.mouse.move(at.x + 50, at.y, { steps: 2 });
  await t.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Grow')!.click());
  await t.locator('.tb-orbit-node', { hasText: 'Delta' }).waitFor({ state: 'attached' });
  await t.clock.runFor(3000);
  assert.equal(Math.round(await panX(t) - from), 50, 'the change did not glide the camera away');
  await t.mouse.move(at.x + 80, at.y);
  const held = await panX(t);
  await t.mouse.up();
  await t.close();
  assert.equal(Math.round(held - from), 80, 'the hand still moves it');
});

test('a drag while the orbit settles after a change pans, and the settling does not undo it', async () => {
  const t = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await t.goto(`http://localhost:${dev.port}/`);
  // the bubbles are still being born, and the camera fits them
  await t.locator('.tb-orbit-node').first().waitFor();
  const r = (await t.locator('.tb-orbit svg').boundingBox())!;
  const at = { x: r.x + 12, y: r.y + 12 };
  await t.mouse.move(at.x, at.y);
  await t.mouse.down();
  await t.mouse.move(at.x + 60, at.y, { steps: 6 });
  await t.mouse.up();
  await t.waitForFunction(() => [...document.querySelectorAll<SVGGElement>('.tb-orbit-node')].every(n => n.style.opacity === '1'));
  const x = await restingX(t);
  const fit = r.width / 2;
  await t.close();
  assert.ok(x - fit > 40, `the camera kept the pan: ${x} against ${fit} fitted`);
});

test('a zoom while the orbit settles after a change stays', async () => {
  const t = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await t.goto(`http://localhost:${dev.port}/`);
  await t.locator('.tb-orbit-node').first().waitFor();
  const r = (await t.locator('.tb-orbit svg').boundingBox())!;
  await t.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await t.keyboard.down('Control');
  for (let i = 0; i < 4; i++) await t.mouse.wheel(0, -100);
  await t.keyboard.up('Control');
  const zoomed = await scaleOf(t);
  await t.waitForFunction(() => [...document.querySelectorAll<SVGGElement>('.tb-orbit-node')].every(n => n.style.opacity === '1'));
  await restingX(t);
  const after = await scaleOf(t);
  await t.close();
  assert.equal(after, zoomed, 'the fit left the zoom as it was');
});

test("a click on a neighbour's name, under its circle, picks it", async () => {
  const t = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await t.goto(`http://localhost:${dev.port}/`);
  await t.waitForFunction(() => [...document.querySelectorAll<SVGGElement>('.tb-orbit-node')].length === 3 &&
    [...document.querySelectorAll<SVGGElement>('.tb-orbit-node')].every(n => n.style.opacity === '1'));
  await restingX(t);
  const at = await t.evaluate(() => {
    const node = [...document.querySelectorAll('.tb-orbit-node')].find(n => n.querySelector('title')?.textContent?.startsWith('Gamma'))!;
    const title = node.querySelector('text.tb-orbit-title')!.getBoundingClientRect();
    const circle = node.querySelector('circle.tb-orbit-body')!.getBoundingClientRect();
    // the middle of the name, and a gap between its words is the name too: its middle row, below the circle
    return { x: title.left + title.width / 2, y: title.top + title.height / 2, below: title.top >= circle.bottom - 1 };
  });
  assert.ok(at.below, 'the name is under the circle');
  await t.mouse.click(at.x, at.y);
  await t.getByText('Picked c', { exact: true }).waitFor({ timeout: 3000 });
  await t.close();
});

test('a grid handle whose capture is lost stops dragging and keeps the width it reached', async () => {
  const h = await centre('.tb-grid-handle');
  await page.mouse.move(h.x, h.y);
  await page.mouse.down();
  await page.mouse.move(h.x + 80, h.y, { steps: 5 });
  assert.equal(await page.locator('.tb-grid-handle.tb-dragging').count(), 1, 'the drag is on');
  await loseCapture('.tb-grid-handle');
  const below = await centre('text=Below the grid');
  await page.mouse.move(below.x, below.y + 40);
  await page.mouse.up();
  assert.equal(await page.locator('.tb-grid-handle.tb-dragging').count(), 0, 'losing the capture ends the drag');
  const kept = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('trebol-grid:'))
    .map(k => localStorage.getItem(k)));
  assert.equal(kept.length, 1, 'the width the drag reached is kept');
  assert.match(kept[0]!, /^\[\d+,null\]$/);
});

test('a row drag whose release the page never hears ends at the next move with no button, and moves nothing', async () => {
  const from = await centre('text=Row one');
  const to = await centre('text=Row three');
  // something on the page swallows the release
  await page.evaluate(() => {
    const swallow = (e: Event): void => { e.stopImmediatePropagation(); removeEventListener('pointerup', swallow, true); };
    addEventListener('pointerup', swallow, true);
  });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 20, { steps: 4 });
  await page.mouse.move(to.x, to.y + to.h / 3, { steps: 6 });
  assert.equal(await page.locator('html.tb-drag-active').count(), 1, 'the row is being dragged');
  await page.mouse.up();
  await page.mouse.move(to.x + 5, to.y + 5, { steps: 3 });
  assert.equal(await page.locator('html.tb-drag-active').count(), 0, 'a move with no button ends the drag');
  assert.equal(await page.getByText('Not moved', { exact: true }).count(), 1, 'nothing was moved');
});

test('the dev tools grip whose capture is lost resizes no more on hover, and keeps the height', async () => {
  await page.keyboard.press('Control+Backquote');
  await page.locator('.tb-dev-grip').waitFor();
  const panelHeight = (): Promise<number> => page.evaluate(() =>
    (document.querySelector('.tb-dev-tools') as HTMLElement).getBoundingClientRect().height);
  const g = await centre('.tb-dev-grip');
  await page.mouse.move(g.x, g.y);
  await page.mouse.down();
  await page.mouse.move(g.x, g.y - 100, { steps: 5 });
  const reached = await panelHeight();
  await loseCapture('.tb-dev-grip');
  await page.mouse.move(g.x, 20);
  await page.mouse.up();
  const saved = await page.evaluate(() => Object.entries(sessionStorage)
    .map(([, v]) => { try { return JSON.parse(v) as { height?: number }; } catch { return null; } })
    .find(v => v !== null && typeof v === 'object' && typeof v.height === 'number')?.height ?? null);
  assert.equal(saved, Math.round(reached), 'the height the drag reached is kept');
  // hover the grip from its top to its bottom edge: the panel stays as it is
  const now = await page.locator('.tb-dev-grip').boundingBox();
  assert.ok(now);
  await page.mouse.move(now.x + now.width / 2, now.y + 1);
  await page.mouse.move(now.x + now.width / 2, now.y + now.height - 1, { steps: 3 });
  assert.equal(await panelHeight(), reached, 'a move with no button leaves the height');
  assert.deepEqual(errors, []);
});
