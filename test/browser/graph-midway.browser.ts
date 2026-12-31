// The graph of trebol-graph when things change halfway: rows set again while the nodes are still settling, the
// face moved to another place on the page while it lays out, positions given with new nodes, rows reordered while
// a node is dragged, a drag cut short (the touch cancelled, a second finger, the pointer lost), a long press on a
// touch screen, and motion turned off or on while the layout runs.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type CDPSession, type Page } from 'playwright';
import type { Dev } from '../../tools/dev.ts';
import { serve, open, run, settled, until, positions, posOf, type Opened, type Pos } from './graph.ts';

const graph = (page: Page) => page.locator('.tb-widget').first();

let dir = '';
let dev: Dev;
let browser: Browser;
const pages: Page[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-graph-midway-'));
  dev = await serve(dir, 'app');
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function fresh(reducedMotion: 'reduce' | 'no-preference' = 'no-preference'): Promise<Opened> {
  for (const p of pages.splice(0)) await p.close();
  const o = await open(browser, dev, { reducedMotion });
  pages.push(o.page);
  return o;
}

/** A tree of `n` nodes: node i+1 hangs from node i/2+1. */
const TREE = (n: number): string =>
  `g/nodes: collect [repeat i ${n} [keep make map! reduce ['id i 'labels [] 'name rejoin ["N" i]]]] ` +
  `g/edges: collect [repeat i ${n - 1} [keep make map! reduce ['id 10000 + i 'type 'LINK 'from i + 1 'to (to integer! i / 2) + 1]]] true`;

/** Waits until the layout of the page's graph has run at least `ticks` ticks and is still running. */
async function midLayout(page: Page, ticks: number): Promise<void> {
  await page.waitForFunction((t: number) => {
    const g = document.querySelector('.tb-widget') as unknown as { sim: { ticks: number } | null };
    return g.sim !== null && g.sim.ticks >= t;
  }, ticks, { timeout: 10000, polling: 1 });
}

/** Where each node is now, read from the element itself, by id. */
const now = (page: Page): Promise<Record<string, [number, number]>> => page.evaluate(() => {
  const g = document.querySelector('.tb-widget') as unknown as { graphNodes: Array<{ key: string; x: number; y: number }> };
  return Object.fromEntries(g.graphNodes.map(n => [n.key, [n.x, n.y]]));
});

/** How many of the nodes in `a` are more than `px` away from where `b` has them. */
function moved(a: Record<string, [number, number]>, b: Pos[], px = 1): number {
  const at = new Map(b.map(p => [String(p[0]), p]));
  let k = 0;
  for (const [key, [x, y]] of Object.entries(a)) {
    const p = at.get(key.slice(1));
    if (p !== undefined && Math.hypot(p[1] - x, p[2] - y) > px) k++;
  }
  return k;
}

const stopped = (page: Page): Promise<boolean> =>
  page.evaluate(() => (document.querySelector('.tb-widget') as unknown as { sim: unknown }).sim === null);

test('rows set again while the layout runs, with the same nodes and edges, settle where they would have', async () => {
  let o = await fresh();
  await run(o.page, TREE(500));
  await midLayout(o.page, 30);
  const early = await now(o.page);
  const whole = await settled(o.page, 500);
  assert.ok(moved(early, whole) > 250, `only ${moved(early, whole)} of 500 nodes moved after tick 30 with nothing changed`);

  o = await fresh();
  await run(o.page, TREE(500));
  await midLayout(o.page, 30);
  await o.page.evaluate(() => {
    const g = document.querySelector('.tb-widget') as unknown as { nodes: Array<Record<string, unknown>> };
    g.nodes = g.nodes.map(r => ({ ...r, name: `${String(r['name'])}!` }));
  });
  const after = await settled(o.page, 500);
  assert.ok(await stopped(o.page), 'the layout came to rest');
  for (const p of whole) {
    const q = after.find(a => a[0] === p[0])!;
    assert.ok(Math.abs(q[1] - p[1]) < 1e-6 && Math.abs(q[2] - p[2]) < 1e-6, `node ${String(p[0])} at ${q[1]},${q[2]}, not ${p[1]},${p[2]}`);
  }
});

test('a node taken away while the layout runs: the others go on moving and come to rest', async () => {
  const o = await fresh();
  await run(o.page, TREE(500));
  await midLayout(o.page, 30);
  await o.page.evaluate(() => {
    const g = document.querySelector('.tb-widget') as unknown as { nodes: Array<Record<string, unknown>> };
    g.nodes = g.nodes.filter(r => r['id'] !== 500);
  });
  const then = await now(o.page);
  const after = await settled(o.page, 499);
  assert.ok(await stopped(o.page), 'the layout came to rest');
  assert.equal(after.some(p => p[0] === 500), false, 'the node taken away has no place');
  assert.ok(moved(then, after) > 250, `only ${moved(then, after)} of 499 nodes moved after the change`);
});

test('edges set again while the layout runs: the nodes follow the new edges and come to rest', async () => {
  const o = await fresh();
  await run(o.page, TREE(500));
  await midLayout(o.page, 30);
  await o.page.evaluate(() => {
    const g = document.querySelector('.tb-widget') as unknown as { edges: Array<Record<string, unknown>> };
    g.edges = g.edges.slice(0, 400);
  });
  const then = await now(o.page);
  const after = await settled(o.page, 500);
  assert.ok(await stopped(o.page), 'the layout came to rest');
  assert.ok(moved(then, after) > 250, `only ${moved(then, after)} of 500 nodes moved after the change`);
});

test('with motion reduced, a node taken away while the layout runs: the others go on and come to rest', async () => {
  // big enough that the layout takes many slices
  const o = await fresh('reduce');
  await run(o.page, TREE(3000));
  await midLayout(o.page, 30);
  await o.page.evaluate(() => {
    const g = document.querySelector('.tb-widget') as unknown as { nodes: Array<Record<string, unknown>> };
    g.nodes = g.nodes.filter(r => r['id'] !== 3000);
  });
  const then = await now(o.page);
  const after = await settled(o.page, 2999, 'g', 30000);
  assert.ok(await stopped(o.page), 'the layout came to rest');
  assert.ok(moved(then, after) > 1500, `only ${moved(then, after)} of 2999 nodes moved after the change`);
});

test('the face taken off the page and put back while the layout runs: it goes on and comes to rest', async () => {
  const o = await fresh();
  await run(o.page, TREE(500));
  await midLayout(o.page, 30);
  await o.page.evaluate(() => {
    const g = document.querySelector('.tb-widget')!;
    const parent = g.parentNode!, next = g.nextSibling;
    parent.removeChild(g);
    parent.insertBefore(g, next);
  });
  const then = await now(o.page);
  const after = await settled(o.page, 500);
  assert.ok(await stopped(o.page), 'the layout came to rest');
  assert.ok(moved(then, after) > 250, `only ${moved(then, after)} of 500 nodes moved after it came back`);
});

/**
 * Sets on the page's graph what `set` gives (nodes, edges, positions, in one turn), and reads, before the layout's
 * first step, how far each node of `ids` starts from node 1.
 */
async function startsFrom1(page: Page, set: string, ids: number[]): Promise<number[]> {
  return page.evaluate(async ([set, ids]) => {
    const g = document.querySelector('.tb-widget') as unknown as Record<string, unknown> & {
      graphNodes: Array<{ key: string; x: number; y: number }>; onFrame(): void;
    };
    const frame = g.onFrame;
    g.onFrame = () => undefined; // no step of the layout until read
    Object.assign(g, (0, eval)(`(${set as string})`) as Record<string, unknown>);
    await Promise.resolve();
    const at = (id: number) => g.graphNodes.find(n => n.key === `n${id}`)!;
    const one = at(1);
    const out = (ids as number[]).map(id => Math.hypot(at(id).x - one.x, at(id).y - one.y));
    g.onFrame = frame;
    (g as unknown as { frame: number }).frame = 0;
    (g as unknown as { paint(): void }).paint();
    return out;
  }, [set, ids] as const);
}

const TREE_JS = `{
  nodes: Array.from({ length: 200 }, (_, i) => ({ id: i + 1, labels: [], name: 'N' + (i + 1) })),
  edges: Array.from({ length: 199 }, (_, i) => ({ id: 10001 + i, type: 'LINK', from: i + 2, to: Math.floor((i + 1) / 2) + 1 })),
  positions: [[1, 3000, 3000, true]] }`;

test('positions set in the same turn as the nodes: the nodes they do not name start around the named ones', async () => {
  const o = await fresh();
  const d = await startsFrom1(o.page, TREE_JS, [2, 3]);
  for (const x of d) assert.ok(x < 80, `a node joined to node 1 starts ${Math.round(x)} away from it`);
  const ps = await settled(o.page, 200);
  assert.deepEqual(ps.find(p => p[0] === 1), [1, 3000, 3000, true]);
});

test('positions set a turn after the nodes, while the layout runs: the others start again around them', async () => {
  const o = await fresh();
  await run(o.page, TREE(200));
  await midLayout(o.page, 5);
  const d = await startsFrom1(o.page, `{ positions: [[1, 3000, 3000, true]] }`, [2, 3]);
  for (const x of d) assert.ok(x < 80, `a node joined to node 1 starts ${Math.round(x)} away from it`);
  const ps = await settled(o.page, 200);
  assert.deepEqual(ps.find(p => p[0] === 1), [1, 3000, 3000, true]);
});

/** Where node `id` is on the page, and the graph point under a page point. */
const onPage = (page: Page, id: number): Promise<{ x: number; y: number }> => page.evaluate((id: number) => {
  const g = document.querySelector('.tb-widget') as unknown as HTMLElement & { nodeAt: Map<string, number>; screenOf(i: number): { x: number; y: number } };
  const r = g.getBoundingClientRect(), p = g.screenOf(g.nodeAt.get(`n${id}`)!);
  return { x: r.left + g.clientLeft + p.x, y: r.top + g.clientTop + p.y };
}, id);
const graphAt = (page: Page, x: number, y: number): Promise<{ x: number; y: number }> => page.evaluate(([x, y]) => {
  const g = document.querySelector('.tb-widget') as unknown as HTMLElement & { view: { k: number; tx: number; ty: number } };
  const r = g.getBoundingClientRect();
  return { x: (x - r.left - g.clientLeft - g.view.tx) / g.view.k, y: (y - r.top - g.clientTop - g.view.ty) / g.view.k };
}, [x, y] as const);

test('rows set again in another order while a node is dragged: the node dragged goes on moving, no other', async () => {
  const o = await fresh();
  await run(o.page, 'four');
  await settled(o.page, 4);
  const before = await positions(o.page);
  const a = await onPage(o.page, 1);
  await o.page.mouse.move(a.x, a.y);
  await o.page.mouse.down();
  await o.page.mouse.move(a.x + 10, a.y + 10, { steps: 3 });
  await o.page.evaluate(() => {
    const g = document.querySelector('.tb-widget') as unknown as { nodes: unknown[] };
    g.nodes = [...g.nodes].reverse();
  });
  await o.page.mouse.move(a.x + 60, a.y + 40, { steps: 5 });
  const to = await graphAt(o.page, a.x + 60, a.y + 40);
  await o.page.mouse.up();
  const ps = await settled(o.page, 4);
  const one = posOf(ps, 1)!, four = posOf(ps, 4)!, four0 = posOf(before!, 4)!;
  assert.ok(Math.hypot(one[1] - to.x, one[2] - to.y) < 1.5, `node 1 is at ${one[1]},${one[2]}, not ${to.x},${to.y}`);
  assert.equal(one[3], true, 'node 1 is pinned where it was dropped');
  assert.ok(Math.hypot(four[1] - four0[1], four[2] - four0[2]) < 1.5, `node 4 moved from ${four0[1]},${four0[2]} to ${four[1]},${four[2]}`);
});

/**
 * Presses a finger on a page point for `ms`, then lifts it; the graph's menu events on the way, by what they chose.
 * With `system`, the browser's own context menu event comes that many ms into the press, as Chrome on Android
 * sends it (desktop Chromium's touch emulation sends none).
 */
async function longPress(page: Page, at: { x: number; y: number }, ms: number, system?: number): Promise<unknown[]> {
  await page.evaluate(() => {
    const w = window as unknown as { menus?: unknown[] };
    if (w.menus === undefined) document.querySelector('.tb-widget')!.addEventListener('menu', e => w.menus!.push((e as CustomEvent).detail.row));
    w.menus = [];
  });
  const cdp = await page.context().newCDPSession(page);
  const pt = [{ x: at.x, y: at.y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt });
  if (system !== undefined) {
    await page.waitForTimeout(system);
    await page.evaluate(({ x, y }) => {
      document.querySelector('.tb-widget')!.dispatchEvent(new PointerEvent('contextmenu', {
        bubbles: true, cancelable: true, composed: true, pointerType: 'touch', button: 0, clientX: x, clientY: y,
      }));
    }, at);
  }
  await page.waitForTimeout(ms - (system ?? 0));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(300);
  await cdp.detach();
  return page.evaluate(() => (window as unknown as { menus: unknown[] }).menus);
}

test('a long press on a node opens the menu once, on that node, also where the system sends its own context menu', async () => {
  for (const p of pages.splice(0)) await p.close();
  const o = await open(browser, dev, { hasTouch: true });
  pages.push(o.page);
  await run(o.page, 'four');
  await settled(o.page, 4);
  // the keyboard's place is on another node, so a menu there would be the wrong one
  await o.page.evaluate(() => { (document.querySelector('.tb-widget') as unknown as { focusKey: string }).focusKey = 'n4'; });
  const a = await onPage(o.page, 2);
  for (const system of [undefined, 480, 620]) {
    const menus = await longPress(o.page, a, 900, system);
    assert.equal(menus.length, 1, `system menu at ${system}: the menu opened ${menus.length} times: ${JSON.stringify(menus)}`);
    assert.equal((menus[0] as { id: number } | null)?.id, 2, `system menu at ${system}: ${JSON.stringify(menus)}`);
    await o.page.keyboard.press('Escape');
  }
});

// ---------- a drag cut short ----------

/** A touch page with the four nodes at rest; the CDP session that sends its touches. */
async function touchFour(): Promise<{ o: Opened; cdp: CDPSession }> {
  for (const p of pages.splice(0)) await p.close();
  const o = await open(browser, dev, { hasTouch: true });
  pages.push(o.page);
  await run(o.page, 'four');
  await settled(o.page, 4);
  return { o, cdp: await o.page.context().newCDPSession(o.page) };
}

/** Drags node 1 by a finger to 60, 40 px from where it is; where in the graph that is. */
async function fingerDrag(page: Page, cdp: CDPSession): Promise<{ x: number; y: number }> {
  const a = await onPage(page, 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y, id: 1 }] });
  for (let k = 1; k <= 6; k++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + 10 * k, y: a.y + 40 * k / 6, id: 1 }] });
  }
  // touch moves reach the page with its frames: the last one is in before anything else comes
  await page.waitForTimeout(100);
  return graphAt(page, a.x + 60, a.y + 40);
}

/** The positions facet says node 1 is pinned at `to`. */
async function droppedAt(page: Page, to: { x: number; y: number }, how: string): Promise<void> {
  const ps = await settled(page, 4);
  const one = posOf(ps, 1)!;
  assert.equal(one[3], true, `${how}: node 1 is pinned where it was left: ${JSON.stringify(one)}`);
  assert.ok(Math.hypot(one[1] - to.x, one[2] - to.y) < 1.5, `${how}: node 1 is at ${one[1]},${one[2]}, not ${to.x},${to.y}`);
}

test('a node dragged by a finger and the touch cancelled: positions say where it was left, pinned', async () => {
  const { o, cdp } = await touchFour();
  const to = await fingerDrag(o.page, cdp);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await droppedAt(o.page, to, 'touch cancelled');
  await cdp.detach();
});

test('a node dragged by a finger and a second finger put down: positions say where it was left, pinned', async () => {
  const { o, cdp } = await touchFour();
  const to = await fingerDrag(o.page, cdp);
  const a = await onPage(o.page, 1);
  const r = await graph(o.page).boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y, id: 1 }, { x: r!.x + 10, y: r!.y + r!.height - 10, id: 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await droppedAt(o.page, to, 'second finger');
  await cdp.detach();
});

test('a finger whose capture is lost and lifted outside the graph leaves no contact behind: the next drag drags, no zoom', async () => {
  const { o, cdp } = await touchFour();
  await o.page.evaluate(() => {
    const g = document.querySelector('.tb-widget')!;
    g.addEventListener('pointerdown', e => { (window as unknown as { lastId: number }).lastId = (e as PointerEvent).pointerId; });
  });
  const to = await fingerDrag(o.page, cdp);
  await o.page.evaluate(() => document.querySelector('.tb-widget')!.releasePointerCapture((window as unknown as { lastId: number }).lastId));
  const r = (await graph(o.page).boundingBox())!;
  const out = { x: r.x + r.width / 2, y: r.y + r.height + 30 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: out.x, y: out.y, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await droppedAt(o.page, to, 'capture lost');
  const k0 = await o.page.evaluate(() => (document.querySelector('.tb-widget') as unknown as { view: { k: number } }).view.k);
  for (const id of [2, 3]) {
    const a = await onPage(o.page, id);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y, id: 1 }] });
    for (let k = 1; k <= 6; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + 5 * k, y: a.y + 5 * k, id: 1 }] });
    await o.page.waitForTimeout(100);
    const at = await graphAt(o.page, a.x + 30, a.y + 30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const ps = await settled(o.page, 4);
    const n = posOf(ps, id)!;
    assert.ok(n[3] === true && Math.hypot(n[1] - at.x, n[2] - at.y) < 1.5, `drag of node ${id} after: ${JSON.stringify(n)}, not ${at.x},${at.y}`);
  }
  const k1 = await o.page.evaluate(() => (document.querySelector('.tb-widget') as unknown as { view: { k: number } }).view.k);
  assert.equal(k1, k0, 'no zoom');
  await cdp.detach();
});

test('a node dragged by the mouse and the pointer capture lost before the button is let go outside: positions say where it was left', async () => {
  const o = await fresh();
  await run(o.page, 'four');
  await settled(o.page, 4);
  const a = await onPage(o.page, 1);
  await o.page.mouse.move(a.x, a.y);
  await o.page.mouse.down();
  await o.page.mouse.move(a.x + 60, a.y + 40, { steps: 6 });
  const to = await graphAt(o.page, a.x + 60, a.y + 40);
  await o.page.evaluate(() => { const g = document.querySelector('.tb-widget')!; for (const id of [1, 2]) try { g.releasePointerCapture(id); } catch { /* not this one */ } });
  const out = await o.page.evaluate(() => { const r = document.querySelector('.tb-widget')!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom + 30 }; });
  assert.equal(await o.page.evaluate(({ x, y }) => document.querySelector('.tb-widget')!.contains(document.elementFromPoint(x, y)), out), false, 'the point is outside the graph');
  await o.page.mouse.move(out.x, out.y, { steps: 3 });
  await o.page.mouse.up();
  await droppedAt(o.page, to, 'capture lost');
});

// ---------- motion changed while the layout runs ----------

test('motion turned off while the layout runs: it goes on with no drawing and comes to rest', async () => {
  const o = await fresh('no-preference');
  await run(o.page, TREE(500));
  await midLayout(o.page, 30);
  await o.page.emulateMedia({ reducedMotion: 'reduce' });
  await settled(o.page, 500);
  assert.ok(await stopped(o.page), 'the layout came to rest');
});

test('motion turned on while the layout runs with none: it goes on and comes to rest', async () => {
  const o = await fresh('reduce');
  await run(o.page, TREE(3000));
  await midLayout(o.page, 30);
  await o.page.emulateMedia({ reducedMotion: 'no-preference' });
  await settled(o.page, 3000, 'g', 30000);
  assert.ok(await stopped(o.page), 'the layout came to rest');
});

test('motion turned on while a slow machine lays out with none: the layout goes on in frames, with no event to wait for', async () => {
  // a race of the browser's: three tries, so a loss shows
  for (let i = 0; i < 3; i++) await slowSwitch();
});

async function slowSwitch(): Promise<void> {
  const o = await fresh('reduce');
  // a slow machine: a slice of the quiet layout is waiting when motion comes on, and sees it before any frame does
  const cdp = await o.page.context().newCDPSession(o.page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
  await run(o.page, TREE(3000));
  await midLayout(o.page, 30);
  const ticks = (): Promise<number> =>
    o.page.evaluate(() => (document.querySelector('.tb-widget') as unknown as { sim: { ticks: number } | null }).sim?.ticks ?? Infinity);
  const before = await ticks();
  await o.page.emulateMedia({ reducedMotion: 'no-preference' });
  await until(async () => (await ticks()) > before + 5, 20000, 'the layout went on in frames after motion came on');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await settled(o.page, 3000, 'g', 30000);
  assert.ok(await stopped(o.page), 'the layout came to rest');
}

/** The graph's view: its zoom and where its origin is on the face. */
const viewOf = (page: Page): Promise<{ k: number; tx: number; ty: number }> =>
  page.evaluate(() => ({ ...(document.querySelector('.tb-widget') as unknown as { view: { k: number; tx: number; ty: number } }).view }));

test('a pan goes as far as the mouse, also when the wheel zooms halfway through it: the zoom stays', async () => {
  const { page } = await fresh();
  await run(page, 'four');
  await settled(page, 4);
  const r = (await graph(page).boundingBox())!;
  const at = { x: r.x + 8, y: r.y + 8 };
  await page.mouse.move(at.x, at.y);
  const v0 = await viewOf(page);
  await page.mouse.down();
  await page.mouse.move(at.x + 50, at.y, { steps: 1 });
  const v1 = await viewOf(page);
  assert.equal(Math.round(v1.tx - v0.tx), 50, 'one move of 50 pixels pans 50');
  await page.mouse.wheel(0, -100);
  await page.waitForFunction((k: number) => (document.querySelector('.tb-widget') as unknown as { view: { k: number } }).view.k !== k, v1.k);
  const v2 = await viewOf(page);
  await page.mouse.move(at.x + 80, at.y, { steps: 1 });
  const v3 = await viewOf(page);
  await page.mouse.up();
  assert.equal(v3.k, v2.k, 'the zoom stays');
  assert.equal(Math.round(v3.tx - v2.tx), 30, 'the hand moves on from the zoom');
  assert.equal(Math.round(v3.ty - v2.ty), 0);
});
