// The graph of trebol-graph in more places of a built app in headless Chromium: the rules of color, size and
// caption as docs/ui/14-graphs.md gives them; the colors a label gets with no rule; a graph in a hidden part, in
// an inert one, far down a scrolled page inside a row and a panel; 1,000 nodes and 5,000 edges at 4x CPU; and
// nothing of the add-on leaking out of the app.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import type { Dev } from '../../tools/dev.ts';
import {
  serve, open, run, until, place, shot, node, inkIn, cost, focusIn, useDecoder, type Opened, type Spot, type Shot,
} from './graph.ts';

let dir = '';
const devs: Record<string, Dev> = {};
let browser: Browser;
const pages: Page[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-graph-views-'));
  for (const f of ['rules', 'extras', 'big', 'app']) devs[f] = await serve(dir, f);
  devs.plain = await serve(dir, 'plain', false);
  browser = await chromium.launch();
  await useDecoder(browser);
});

after(async () => {
  await browser?.close();
  for (const d of Object.values(devs)) await d.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function fresh(app: string, graphs = true): Promise<Opened> {
  for (const p of pages.splice(0)) await p.close();
  const o = await open(browser, devs[app]!, { graphs });
  pages.push(o.page);
  return o;
}
const nth = (page: Page, i: number) => page.locator('.tb-widget').nth(i);
const clean = (o: Opened): string[] => o.errors.filter(e => !/favicon/.test(e));
const rgbDist = (a: Spot, b: Spot): number => Math.hypot(a.rgb[0] - b.rgb[0], a.rgb[1] - b.rgb[1], a.rgb[2] - b.rgb[2]);

/** The blobs of a shot that are round enough to be nodes. */
const nodes = (s: Shot): Spot[] => s.spots.filter(p => p.w >= 4 && p.h >= 4 && Math.abs(p.w - p.h) <= Math.max(3, p.w * 0.35));

/** Nodes in rows: blobs whose middles are level, each row left to right. */
function rows(s: Shot): Spot[][] {
  const out: Spot[][] = [];
  for (const p of nodes(s).sort((a, b) => a.y - b.y)) {
    const last = out.at(-1);
    if (last && Math.abs(last[0]!.y - p.y) < 6) last.push(p); else out.push([p]);
  }
  return out.map(r => r.sort((a, b) => a.x - b.x));
}

/** The ink under a node, where its caption goes. */
const under = (s: Shot, p: { x: number; maxy: number }) => inkIn(s, { x: p.x - 30, y: p.maxy + 2, w: 60, h: 18 });

// ---------- rules ----------

describe('rules: color, size and caption', () => {
  let s: Shot;
  let byId: Record<number, Spot>;
  let rowOf: Spot[][];

  before(async () => {
    const o = await fresh('rules');
    await run(o.page, 'load-rules');
    await run(o.page, 'place-rules');
    await run(o.page, `act r 'fit  true`);
    await o.page.waitForTimeout(800);
    s = await shot(nth(o.page, 0));
    const rs = rows(s);
    const find = (n: number) => rs.find(r => r.length === n);
    const r0 = find(5), r1 = find(6), r2 = find(4);
    assert.ok(r0 && r1 && r2, `three rows of 5, 6 and 4 colored nodes: ${rs.map(r => r.length).join(', ')}`);
    rowOf = [r0, r1, r2];
    byId = {};
    r0.forEach((p, i) => { byId[1 + i] = p; });
    r1.forEach((p, i) => { byId[6 + i] = p; });
    r2.forEach((p, i) => { byId[12 + i] = p; });
    assert.deepEqual(clean(o), []);
  });

  test('a label rule is matched whatever its case, and as a text when it is not a word', () => {
    assert.equal(byId[1]!.hue, 'red', 'label customer matches Customer');
    assert.equal(byId[4]!.hue, 'red', 'and "CUSTOMER"');
    assert.equal(byId[2]!.hue, 'blue', 'label "Spare part" matches a label written as a text');
    assert.equal(byId[5]!.hue, 'green');
  });

  test('a node with several labels takes the first rule that matches one of them, in the order the rules are written', () => {
    assert.equal(byId[3]!.hue, 'red', 'labels [Part Customer]: the customer rule comes first');
  });

  test('size-by: the smallest value gets the first radius, the largest the second; missing or not a number keeps the default', () => {
    const w = (id: number) => byId[id]!.w;
    const small = w(6) / w(7), plain = w(8) / w(7), notNumber = w(9) / w(7);
    assert.ok(small > 0.12 && small < 0.34, `6 against 30: ${small}`);
    assert.ok(plain > 0.3 && plain < 0.52, `the default 12 against 30: ${plain}`);
    assert.ok(notNumber > 0.3 && notNumber < 0.52, `a value that is not a number keeps 12: ${notNumber}`);
    for (const id of [6, 7, 8, 9]) assert.equal(byId[id]!.hue, 'orange');
  });

  test('size-by with a single value keeps the default size for all of them', () => {
    assert.ok(Math.abs(byId[10]!.w - byId[8]!.w) <= 2 && Math.abs(byId[11]!.w - byId[8]!.w) <= 2,
      `${byId[10]!.w} ${byId[11]!.w} vs ${byId[8]!.w}`);
  });

  test('color-by: the same value the same color, another value another; a node without the field keeps the rule\'s color', () => {
    assert.ok(rgbDist(byId[12]!, byId[13]!) < 25, 'north and north');
    assert.ok(rgbDist(byId[12]!, byId[14]!) > 40, 'north and south');
    assert.equal(byId[15]!.hue, 'purple');
  });

  test('caption none leaves nodes without caption; a label\'s caption rule gives its nodes one from that field', async () => {
    const none = await under(s, byId[1]!);
    const coded = await under(s, byId[5]!);
    assert.ok(none.ink < 4, `no caption under node 1: ${none.ink}`);
    assert.ok(coded.ink > 10, `the code under node 5: ${coded.ink}`);
  });

  test('an edge is captioned with its type unless its rule says caption none', async () => {
    // the graph's own numbers to the screen, from the rows the nodes were placed in
    const r0 = rowOf[0]!, r1 = rowOf[1]!;
    const ax = (r0[4]!.x - r0[0]!.x) / 400, bx = r0[0]!.x + 300 * ax;
    const cy = (r1[0]!.y - r0[0]!.y) / 150, dy = r0[0]!.y;
    const at = (x: number, y: number) => ({ x: ax * x + bx, y: cy * y + dy });
    const shown = at(-200, 450), quiet = at(200, 450);
    const box = (p: { x: number; y: number }) => ({ x: p.x - 35, y: p.y - 12, w: 70, h: 24 });
    const a = await inkIn(s, box(shown)), b = await inkIn(s, box(quiet));
    assert.ok(a.ink > b.ink + 15, `SHOWN has its caption, QUIET none: ${a.ink} vs ${b.ink}`);
  });
});

// ---------- with no rules ----------

describe('a graph with no rules', () => {
  const setUp = async (page: Page): Promise<[Shot, Shot]> => {
    await run(page, `p1/nodes: copy/deep [#(id: 1 labels: [Customer] name: "Ada") #(id: 2 labels: [Bike] name: "Road bike") #(id: 3 name: "Plain")]
      p1/edges: [] true`);
    await run(page, `p2/nodes: copy/deep [#(id: 1 labels: [Bike] name: "Cargo bike") #(id: 2 labels: [Customer] name: "Grace")]
      p2/edges: [] true`);
    await run(page, `p1/positions: ${place([[1, -100, 0, true], [2, 0, 0, true], [3, 100, 0, true]])}
      p2/positions: ${place([[1, -100, 0, true], [2, 100, 0, true]])} true`);
    await run(page, `act p1 'fit  act p2 'fit  true`);
    await page.waitForTimeout(800);
    return [await shot(nth(page, 0)), await shot(nth(page, 1))];
  };

  test('each label has a color of its own, the same in another graph and after a reload; no labels is quiet', async () => {
    let o = await fresh('extras');
    const [a, b] = await setUp(o.page);
    const na = nodes(a).sort((x, y) => x.x - y.x), nb = nodes(b).sort((x, y) => x.x - y.x);
    assert.equal(na.length, 2, 'two colored nodes: the one with no labels is in the quiet color');
    assert.equal(nb.length, 2);
    assert.ok(rgbDist(na[0]!, na[1]!) > 40, 'Customer and Bike differ');
    assert.ok(rgbDist(na[0]!, nb[1]!) < 20, 'Customer is the same color in both graphs');
    assert.ok(rgbDist(na[1]!, nb[0]!) < 20, 'and so is Bike');
    // the node with no labels is drawn, quiet, where it was placed
    const third = { x: na[1]!.x + (na[1]!.x - na[0]!.x), y: na[1]!.y };
    const quiet = await inkIn(a, { x: third.x - 8, y: third.y - 8, w: 16, h: 16 });
    assert.ok(quiet.ink > 20, `a circle with no labels is drawn: ${quiet.ink}`);
    assert.deepEqual(clean(o), []);
    o = await fresh('extras');
    const [a2] = await setUp(o.page);
    const n2 = nodes(a2).sort((x, y) => x.x - y.x);
    assert.ok(rgbDist(na[0]!, n2[0]!) < 10 && rgbDist(na[1]!, n2[1]!) < 10, 'the same colors after a reload');
  });

  test('with no caption rule the caption is the name', async () => {
    const o = await fresh('extras');
    const [a] = await setUp(o.page);
    for (const p of nodes(a)) assert.ok((await under(a, p)).ink > 10, 'a caption under the node');
  });
});

// ---------- in places ----------

describe('a graph in places', () => {
  test('a graph in a hidden part keeps its nodes, costs nothing, and draws them when shown', async () => {
    const o = await fresh('extras');
    await run(o.page, 'two hg');
    await run(o.page, 'pin-two hg');
    await o.page.waitForTimeout(800);
    const a = await cost(o.page);
    await o.page.waitForTimeout(1000);
    assert.equal((await cost(o.page)).frames - a.frames, 0, 'no frames while hidden');
    await run(o.page, 'hp/hidden: false  true');
    await run(o.page, `act hg 'fit  true`);
    await o.page.waitForTimeout(800);
    const s = await shot(nth(o.page, 2));
    assert.equal(nodes(s).length, 2, 'both nodes are drawn once the part is shown');
    assert.deepEqual(clean(o), []);
  });

  test('a graph in an inert part cannot be chosen from or tabbed into', async () => {
    const o = await fresh('extras');
    await run(o.page, 'two ig');
    await run(o.page, 'pin-two ig');
    await run(o.page, `act ig 'fit  true`);
    await o.page.waitForTimeout(800);
    const s = await shot(nth(o.page, 3));
    const ns = nodes(s);
    assert.equal(ns.length, 2, 'it is shown as it is');
    const before = await o.page.getByText(/^SEL \d+/).innerText();
    await o.page.mouse.click(ns[0]!.x, ns[0]!.y);
    await o.page.waitForTimeout(600);
    assert.equal(await o.page.getByText(/^SEL \d+/).innerText(), before, 'no on-select');
    await run(o.page, 'true');
    for (let i = 0; i < 12; i++) {
      await o.page.keyboard.press('Tab');
      assert.equal(await focusIn(nth(o.page, 3)), false, `Tab ${i + 1} does not go into the inert graph`);
    }
  });

  test('far down a scrolled page, inside a row and a panel, a click chooses the node under it', async () => {
    const o = await fresh('extras');
    await run(o.page, 'two sg');
    await run(o.page, 'pin-two sg');
    await run(o.page, `act sg 'fit  true`);
    const el = nth(o.page, 4);
    await el.scrollIntoViewIfNeeded();
    await o.page.waitForTimeout(800);
    assert.ok(await o.page.evaluate(() => window.scrollY) > 500, 'the page is scrolled');
    const s = await shot(el);
    for (const [hue, id] of [['red', 1], ['blue', 2]] as const) {
      const p = node(s, hue);
      const was = await o.page.getByText(/^SEL \d+/).innerText();
      await o.page.mouse.click(p.x, p.y);
      const now = await until(async () => { const t = await o.page.getByText(/^SEL \d+/).innerText(); return t !== was ? t : undefined; }, 3000);
      assert.match(now, new RegExp(`\\|"sg"\\|${id}$`), now);
    }
    assert.deepEqual(clean(o), []);
  });
});

// ---------- a big graph ----------

describe('1,000 nodes and 5,000 edges at 4x CPU', () => {
  test('it settles within ten seconds, pans and zooms in reasonable frames, and then rests', async () => {
    const o = await fresh('big');
    await run(o.page, 'make-big');
    const cdp = await o.page.context().newCDPSession(o.page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    try {
      // the time to rest is read in the page, from setting the facets to the element's change: polling through
      // the app's Run button at 4x would add its own cost to what is measured
      await o.page.evaluate(() => {
        const w = window as unknown as { __gsRest: number };
        w.__gsRest = 0;
        document.querySelector('trebol-graph')!.addEventListener('change', () => { w.__gsRest ||= performance.now(); });
      });
      const t0 = await o.page.evaluate(() => performance.now());
      await run(o.page, 'g/nodes: big-nodes  g/edges: big-edges  true');
      await o.page.waitForFunction(() => (window as unknown as { __gsRest: number }).__gsRest > 0, undefined, { timeout: 15000 });
      const took = await o.page.evaluate(t => (window as unknown as { __gsRest: number }).__gsRest - t, t0);
      assert.ok(took < 10000, `settled in ${took} ms`);
      assert.equal(await run(o.page, 'length? any [g/positions []]'), 1000, 'every node has a place');
      const box = (await nth(o.page, 0).boundingBox())!;
      const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await cdp.send('Performance.enable');
      const layouts = async (): Promise<number> =>
        ((await cdp.send('Performance.getMetrics')) as { metrics: Array<{ name: string; value: number }> }).metrics.find(m => m.name === 'LayoutCount')!.value;
      const laidOut = await layouts();
      await o.page.evaluate(() => {
        const w = window as unknown as { __gsTimes: number[]; __gsOn: boolean };
        w.__gsTimes = []; w.__gsOn = true;
        const tick = (t: number) => { w.__gsTimes.push(t); if (w.__gsOn) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      await o.page.mouse.move(c.x, c.y);
      for (let i = 0; i < 10; i++) { await o.page.mouse.wheel(0, i < 5 ? -120 : 120); await o.page.waitForTimeout(60); }
      await o.page.mouse.move(box.x + 10, box.y + box.height - 10);
      await o.page.mouse.down();
      await o.page.mouse.move(box.x + 120, box.y + box.height - 60, { steps: 10 });
      await o.page.mouse.up();
      // panning and zooming draw on the canvas alone: the page around is not laid out again
      assert.ok((await layouts()) - laidOut <= 2, `the page was laid out ${(await layouts()) - laidOut} times`);
      const times = await o.page.evaluate(() => {
        const w = window as unknown as { __gsTimes: number[]; __gsOn: boolean };
        w.__gsOn = false;
        return w.__gsTimes;
      });
      const gaps = times.slice(1).map((t, i) => t - times[i]!).sort((a, b) => a - b);
      const median = gaps[Math.floor(gaps.length / 2)]!, worst = gaps.at(-1)!;
      assert.ok(median < 100, `median frame ${median} ms`);
      assert.ok(worst < 500, `slowest frame ${worst} ms`);
      await o.page.waitForTimeout(3000);
      const a = await cost(o.page);
      await o.page.waitForTimeout(1000);
      assert.equal((await cost(o.page)).frames - a.frames, 0, 'at rest it asks for no frames');
    } finally {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await cdp.detach();
    }
    assert.deepEqual(clean(o), []);
  });
});

// ---------- nothing leaks ----------

describe('the add-on stays inside the app', () => {
  const added = (page: Page): Promise<string[]> => page.evaluate(() => {
    const base = new Set((window as unknown as { __gsBase: string[] }).__gsBase);
    return Object.getOwnPropertyNames(window).filter(n => !base.has(n)).sort();
  });

  test('an app that never imports trebol-graph never downloads it; one that does, does', async () => {
    const plain = await fresh('plain', false);
    assert.deepEqual(plain.requests.filter(u => u.includes('trebol-graph')), []);
    const app = await fresh('app');
    assert.ok(app.requests.some(u => /\/node_modules\/trebol-graph\//.test(u)), app.requests.join('\n'));
  });

  test('the graph adds no name to window that an app without it does not add, and says nothing on the console', async () => {
    const plain = await fresh('plain', false);
    await plain.page.waitForTimeout(500);
    const without = new Set(await added(plain.page));
    const app = await fresh('app');
    await run(app.page, 'four');
    await app.page.waitForTimeout(1500);
    const extra = (await added(app.page)).filter(n => !without.has(n));
    assert.deepEqual(extra, []);
    assert.deepEqual(clean(app), []);
  });
});
