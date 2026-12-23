// Faces that come, go or change places move there over the theme's time, in a built app in headless Chromium:
// faces put in or taken out of a pane, the entries of a rows field, a card that changes lanes, the first row of
// a list and the last, and a tree that opens, closes or loses a row. A user who asks for less motion sees none.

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
  await copyFile(new URL('../fixtures/screens/motion-faces.trb', import.meta.url), join(src, 'app.trb'));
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
  const page = await browser.newPage({ viewport: { width: 1000, height: 1400 }, reducedMotion: motion });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByText('Second note').waitFor({ timeout: 5000 });
  return page;
}

/**
 * Clicks a button, then follows, each frame for a while, the element `css` picks: its top, its opacity and
 * whether it is on the page. With `text`, the element of those that holds it.
 */
type Seen = { top: number; opacity: number; on: boolean; at: number };

/** Clicks `button` and samples, every frame for `ms`, the face `css` holding `text`; `at` is ms since the watch began. */
async function follow(page: Page, button: string, css: string, text: string | null, ms = 500): Promise<Seen[]> {
  const watch = page.evaluate(([css, text, ms]) => new Promise<{ top: number; opacity: number; on: boolean; at: number }[]>(done => {
    const out: { top: number; opacity: number; on: boolean; at: number }[] = [];
    const start = performance.now();
    const look = (): void => {
      const all = Array.from(document.querySelectorAll<HTMLElement>(css as string));
      const e = text === null ? all[0] : all.find(x => x.textContent!.includes(text as string));
      const at = performance.now() - start;
      if (e === undefined) out.push({ top: NaN, opacity: 0, on: false, at });
      else out.push({ top: e.getBoundingClientRect().top, opacity: Number(getComputedStyle(e).opacity), on: e.isConnected, at });
      if (performance.now() - start < (ms as number)) requestAnimationFrame(look);
      else done(out);
    };
    requestAnimationFrame(look);
  }), [css, text, ms] as const);
  await page.getByRole('button', { name: button, exact: true }).click();
  return watch;
}

const between = (seen: { top: number }[], from: number, to: number): boolean =>
  seen.some(s => s.top > Math.min(from, to) + 2 && s.top < Math.max(from, to) - 2);

test('a face put in a pane fades in', async () => {
  const page = await open('no-preference');
  const seen = await follow(page, 'Note in', '.tb-text', 'Third note');
  const shown = seen.filter(s => s.on);
  assert.ok(shown.some(s => s.opacity > 0.05 && s.opacity < 0.95), JSON.stringify(shown.map(s => s.opacity)));
  assert.equal(shown.at(-1)!.opacity, 1);
  await page.close();
});

test('a face taken out of a pane fades where it stood, and goes', async () => {
  const page = await open('no-preference');
  const seen = await follow(page, 'Note out', '.tb-text', 'First note');
  assert.ok(seen.some(s => s.on && s.opacity > 0.05 && s.opacity < 0.95), JSON.stringify(seen.map(s => s.opacity)));
  assert.equal(seen.at(-1)!.on, false);
  await page.close();
});

test('faces that change places in a pane glide there', async () => {
  const page = await open('no-preference');
  const box = async (t: string): Promise<number> => (await page.getByText(t).boundingBox())!.y;
  const from = await box('First note');
  const to = await box('Second note');
  const seen = await follow(page, 'Notes turned', '.tb-text', 'First note');
  assert.ok(between(seen, from, to), `tops ${seen.map(s => s.top).join(' ')} from ${from} to ${to}`);
  assert.ok(Math.abs(seen.at(-1)!.top - to) < 1);
  await page.close();
});

test('faces that all give way to new ones show at once', async () => {
  const page = await open('no-preference');
  const seen = await follow(page, 'Notes anew', '.tb-text', 'Fresh note');
  assert.ok(seen.filter(s => s.on).every(s => s.opacity === 1), JSON.stringify(seen.map(s => s.opacity)));
  assert.equal(await page.getByText('First note').count(), 0);
  await page.close();
});

test('an entry added to a rows field fades in', async () => {
  const page = await open('no-preference');
  const before = await page.locator('.tb-rows input').count();
  const watch = page.evaluate(() => new Promise<number[]>(done => {
    const out: number[] = [];
    const start = performance.now();
    const look = (): void => {
      const entries = Array.from(document.querySelectorAll<HTMLElement>('.tb-rows > *')).filter(e => e.querySelector('input'));
      const last = entries.at(-1);
      if (last !== undefined) out.push(Number(getComputedStyle(last).opacity));
      if (performance.now() - start < 500) requestAnimationFrame(look);
      else done(out);
    };
    requestAnimationFrame(look);
  }));
  await page.locator('.tb-rows > button, .tb-rows > * > button').last().click();
  const seen = await watch;
  assert.equal(await page.locator('.tb-rows input').count(), before + 1);
  assert.ok(seen.some(o => o > 0.05 && o < 0.95), seen.join(' '));
  assert.equal(seen.at(-1), 1);
  await page.close();
});

test('a card moved to another lane travels there', async () => {
  const page = await open('no-preference');
  const card = page.locator('.tb-board li', { hasText: 'Fix brakes' });
  const from = (await card.boundingBox())!;
  const watch = page.evaluate(() => new Promise<number[]>(done => {
    const out: number[] = [];
    const start = performance.now();
    const look = (): void => {
      const e = Array.from(document.querySelectorAll<HTMLElement>('.tb-board li'))
        .find(x => x.textContent!.includes('Fix brakes') && !x.classList.contains('tb-leaving'));
      out.push(e?.getBoundingClientRect().left ?? NaN);
      if (performance.now() - start < 500) requestAnimationFrame(look);
      else done(out);
    };
    requestAnimationFrame(look);
  }));
  await page.getByRole('button', { name: 'Move first job' }).click();
  const lefts = (await watch).filter(Number.isFinite);
  const to = lefts.at(-1)!;
  assert.ok(to > from.x + 50, `the card went right: ${from.x} -> ${to}`);
  assert.ok(lefts.some(l => l > from.x + 2 && l < to - 2), `lefts ${lefts.join(' ')}`);
  // only one card shows at the end
  assert.equal(await page.locator('.tb-board li', { hasText: 'Fix brakes' }).count(), 1);
  await page.close();
});

test('the first row of a list fades in, and the last fades out', async () => {
  const page = await open('no-preference');
  const came = await follow(page, 'One waits', '.tb-list li', 'Ada');
  const shown = came.filter(s => s.on);
  assert.ok(shown.some(s => s.opacity > 0.05 && s.opacity < 0.95), JSON.stringify(shown.map(s => s.opacity)));
  const went = await follow(page, 'None waits', '.tb-list li', 'Ada');
  assert.ok(went.some(s => s.on && s.opacity > 0.05 && s.opacity < 0.95), JSON.stringify(went.map(s => s.opacity)));
  assert.equal(went.at(-1)!.on, false);
  await page.close();
});

test('a folder that opens unfolds, and folds when it closes', async () => {
  const page = await open('no-preference');
  const docs = page.getByRole('treeitem', { name: /Docs/ });
  const heights = async (): Promise<number[]> => page.evaluate(() => new Promise<number[]>(done => {
    const out: number[] = [];
    const start = performance.now();
    const look = (): void => {
      const sub = document.querySelector<HTMLElement>('[role="treeitem"] [role="group"]');
      out.push(sub === null || sub.hidden ? 0 : sub.getBoundingClientRect().height);
      if (performance.now() - start < 500) requestAnimationFrame(look);
      else done(out);
    };
    requestAnimationFrame(look);
  }));
  const opening = heights();
  await docs.locator('.tb-tree-toggle, [aria-hidden]').first().click().catch(() => docs.press('ArrowRight'));
  await page.getByRole('treeitem', { name: 'Letter' }).waitFor();
  const opened = await opening;
  const full = opened.at(-1)!;
  assert.ok(full > 10, `heights ${opened.join(' ')}`);
  assert.ok(opened.some(h => h > 1 && h < full - 1), `heights ${opened.join(' ')}`);
  await docs.focus();
  const closing = heights();
  await page.keyboard.press('ArrowLeft');
  const shut = await closing;
  assert.ok(shut.some(h => h > 1 && h < full - 1), `heights ${shut.join(' ')}`);
  assert.equal(shut.at(-1), 0);
  // a row folding away is not reached from the keyboard
  assert.equal(await page.getByRole('treeitem', { name: 'Letter' }).count(), 0);
  await page.close();
});

test('a tree row that goes fades out where it stood', async () => {
  const page = await open('no-preference');
  const seen = await follow(page, 'Bin a file', '[role="treeitem"]', 'Old');
  assert.ok(seen.some(s => s.on && s.opacity > 0.05 && s.opacity < 0.95), JSON.stringify(seen.map(s => s.opacity)));
  assert.equal(seen.at(-1)!.on, false);
  await page.close();
});

test('a tree in an inert face still shows its rows', async () => {
  const page = await open('no-preference');
  const shelf = page.locator('.tb-tree', { hasText: 'Shelf file' });
  await shelf.waitFor();
  assert.equal(await shelf.locator('[role="treeitem"]').count(), 1);
  assert.equal(await shelf.locator('[role="treeitem"][tabindex="0"]').count(), 1);
  await page.close();
});

test('a face fading away after it was taken out no longer reacts', async () => {
  const page = await open('no-preference');
  await page.getByRole('button', { name: 'Tell runs' }).click();
  const told = page.locator('.tb-text').filter({ hasText: /^runs \d+$/ });
  const before = Number((await told.textContent())!.slice(5));
  // while the gauge still fades, a change runs the reactions again
  const fading = await page.evaluate(() => new Promise<boolean>(done => {
    const button = (name: string): HTMLElement => Array.from(document.querySelectorAll<HTMLElement>('button')).find(b => b.textContent!.trim() === name)!;
    button('Gauge out').click();
    const wait = (): void => {
      const gone = Array.from(document.querySelectorAll('.tb-leaving')).some(e => e.textContent!.includes('Gauge'));
      if (!gone) return void requestAnimationFrame(wait);
      button('Bump').click();
      requestAnimationFrame(() => requestAnimationFrame(() =>
        done(Array.from(document.querySelectorAll('.tb-leaving')).some(e => e.textContent!.includes('Gauge')))));
    };
    requestAnimationFrame(wait);
  }));
  assert.ok(fading, 'the gauge was still fading when the bump came');
  assert.equal(await page.getByText('bumped').count(), 1);
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Tell runs' }).click();
  await page.waitForTimeout(50);
  const after = Number((await told.textContent())!.slice(5));
  // the bump, which came while it faded, did not run its reaction
  assert.equal(after, before);
  await page.close();
});

test('a face fading away after it was taken out no longer ticks', async () => {
  const page = await open('no-preference');
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.tb-text')).some(e => /^ticks ([4-9]|\d\d+)$/.test(e.textContent!)));
  const [at, later] = await page.evaluate(() => new Promise<[number, number]>(done => {
    const count = (): number => Number(Array.from(document.querySelectorAll('.tb-text')).find(e => /^ticks \d+$/.test(e.textContent!))!.textContent!.slice(6));
    Array.from(document.querySelectorAll<HTMLElement>('button')).find(b => b.textContent!.trim() === 'Ticker out')!.click();
    const wait = (): void => {
      if (!Array.from(document.querySelectorAll('.tb-leaving')).some(e => e.textContent!.includes('Ticker'))) return void requestAnimationFrame(wait);
      const at = count();
      setTimeout(() => done([at, count()]), 150);
    };
    requestAnimationFrame(wait);
  }));
  // a tick already on its way may still land
  assert.ok(later - at <= 1, `ticks ${at} -> ${later}`);
  await page.close();
});

test('a user who asks for less motion sees faces come and go at once', async () => {
  const page = await open('reduce');
  const came = await follow(page, 'Note in', '.tb-text', 'Third note', 200);
  assert.ok(came.filter(s => s.on).every(s => s.opacity === 1), JSON.stringify(came));
  const went = await follow(page, 'Note out', '.tb-text', 'First note', 200);
  // the click is told a frame or so later: on show until then, then gone, never half clear
  assert.ok(went.every(s => !s.on || s.opacity === 1), JSON.stringify(went));
  assert.equal(went.at(-1)!.on, false);
  await page.close();
});

/** How much of its track the bar of the busy progress that says `label` fills, and whether it moves. */
async function busyBar(page: Page, label: string): Promise<{ part: number; moving: boolean }> {
  return page.evaluate(label => {
    const wrap = Array.from(document.querySelectorAll<HTMLElement>('.tb-progress-wrap')).find(e => e.textContent!.includes(label))!;
    const bar = wrap.querySelector<HTMLElement>('.tb-indeterminate .tb-progress-bar')!;
    return { part: bar.getBoundingClientRect().width / bar.parentElement!.getBoundingClientRect().width, moving: bar.getAnimations().length > 0 };
  }, label);
}

test('a busy bar inside a still face stands still and fills its track', async () => {
  const page = await open('no-preference');
  assert.deepEqual(await busyBar(page, 'Calm wait'), { part: 1, moving: false });
  assert.equal((await busyBar(page, 'Busy wait')).moving, true);
  await page.close();
});

test('a face put in a pane inside a still face shows at once', async () => {
  const page = await open('no-preference');
  const came = await follow(page, 'Calm in', '.tb-text', 'Calm note', 300);
  const shown = came.filter(s => s.on);
  assert.ok(shown.length > 0 && shown.every(s => s.opacity === 1), JSON.stringify(shown));
  await page.close();
});

test('a theme with motion off moves nothing', async () => {
  const page = await open('no-preference');
  await page.getByRole('button', { name: 'Motion off', exact: true }).click();
  const came = await follow(page, 'Note in', '.tb-text', 'Third note', 300);
  const shown = came.filter(s => s.on);
  assert.ok(shown.length > 0 && shown.every(s => s.opacity === 1), JSON.stringify(shown));
  const went = await follow(page, 'Note out', '.tb-text', 'First note', 200);
  assert.ok(went.every(s => !s.on || s.opacity === 1), JSON.stringify(went));
  assert.deepEqual(await busyBar(page, 'Busy wait'), { part: 1, moving: false });
  await page.close();
});

test('a theme with motion off leaves the page around Trebol moving', async () => {
  const page = await open('no-preference');
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '@keyframes host-spin { to { rotate: 1turn; } } #host-spinner { animation: host-spin 1s linear infinite; }';
    const spinner = document.createElement('div');
    spinner.id = 'host-spinner';
    document.head.append(style);
    document.body.append(spinner);
  });
  await page.getByRole('button', { name: 'Motion off', exact: true }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--tb-move').trim() === '0ms');
  assert.equal(await page.evaluate(() => document.getElementById('host-spinner')!.getAnimations().length), 1);
  assert.deepEqual(await busyBar(page, 'Busy wait'), { part: 1, moving: false });
  await page.close();
});

test('a theme gives the time a change of place takes', async () => {
  const page = await open('no-preference');
  await page.getByRole('button', { name: 'Motion slow', exact: true }).click();
  const came = await follow(page, 'Note in', '.tb-text', 'Third note', 900);
  const shown = came.filter(s => s.on);
  // still fading 300 ms after it came, when the 240 ms of the default are over; measured
  // in time, not frames, so a slow machine that drops frames reads the same
  const move = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tb-move').trim());
  assert.equal(move, '600ms');
  const came0 = shown[0]!.at;
  assert.ok(shown.some(s => s.at - came0 >= 300 && s.opacity < 0.95), JSON.stringify(shown.map(s => [Math.round(s.at - came0), s.opacity])));
  assert.equal(shown.at(-1)!.opacity, 1);
  await page.close();
});

test('no errors in the console', () => {
  assert.deepEqual(errors, []);
});
