// The graph of trebol-graph from the keyboard and for a screen reader, the rows it leaves out, its layout (the
// same every time, keyed by id, grown from handlers) and what it costs at rest and with motion off, in a built
// app in headless Chromium, as docs/ui/14-graphs.md promises.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { run, until, settled, positions, posOf, shot, node, dist, ofHue, inkIn, liveText, cost, focusIn, type Pos, type Shot } from './graph.ts';
import { useApp, fresh, graph, CROSS, four, said, next, sorted, clean } from './graph-app.ts';

useApp();

/** A point of a shot from the face's top left: what the app prints above the graph may move it down the page. */
const inFace = (s: Shot, p: { x: number; y: number }) => ({ x: p.x - s.box.x, y: p.y - s.box.y });

// ---------- the keyboard ----------

async function tabIn(page: Page): Promise<void> {
  await run(page, 'true');
  await page.keyboard.press('Tab');
  assert.ok(await focusIn(graph(page)), 'Tab from the button before it goes into the graph');
}

test('from the keyboard: arrows move the focus, Space chooses, Shift and Space adds, Escape clears, Enter expands', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const up = node(s, 'orange').y < node(s, 'blue').y ? 'ArrowUp' : 'ArrowDown';
  await tabIn(o.page);
  for (let i = 0; i < 3; i++) await o.page.keyboard.press('ArrowLeft');
  let n = (await said(o.page, 'SEL')).n;
  await o.page.keyboard.press('Space');
  let got = await next(o.page, 'SEL', n);
  assert.deepEqual([got.kind, got.ids], ['node', 1], 'the leftmost node');
  await o.page.keyboard.press('ArrowRight');
  await o.page.keyboard.press('Space');
  got = await next(o.page, 'SEL', got.n);
  assert.deepEqual([got.kind, got.ids], ['node', 2], 'the nearest node to the right');
  await o.page.keyboard.press(up);
  await o.page.keyboard.press('Shift+Space');
  got = await next(o.page, 'SEL', got.n);
  assert.deepEqual([got.kind, sorted(got.ids)], ['many', [2, 4]], 'the node in that direction, added');
  await o.page.keyboard.press('Escape');
  got = await next(o.page, 'SEL', got.n);
  assert.deepEqual([got.kind, got.ids], [null, null]);
  n = (await said(o.page, 'EXP')).n;
  await o.page.keyboard.press('Enter');
  const e = await next(o.page, 'EXP', n);
  assert.equal(e.kind, 4);
});

test('the menu key opens the menu of the focused node, chosen first', async () => {
  const o = await fresh();
  await four(o.page);
  await tabIn(o.page);
  for (let i = 0; i < 3; i++) await o.page.keyboard.press('ArrowLeft');
  const n = (await said(o.page, 'SEL')).n;
  const m = (await said(o.page, 'MENU')).n;
  await o.page.keyboard.press('ContextMenu');
  const got = await next(o.page, 'SEL', n);
  assert.deepEqual([got.kind, got.ids], ['node', 1]);
  await o.page.locator('[role=menuitem]', { hasText: 'Open' }).click();
  const picked = await next(o.page, 'MENU', m);
  assert.deepEqual([picked.kind, picked.ids], ['open', 1]);
});

test('a focused node hidden: Space, Enter and the menu key do nothing to it; an arrow takes a node shown', async () => {
  const o = await fresh();
  await four(o.page);
  await tabIn(o.page);
  for (let i = 0; i < 3; i++) await o.page.keyboard.press('ArrowLeft');
  await run(o.page, 'g/hide: #(nodes: [1]) true');
  await graph(o.page).focus();
  const sel = (await said(o.page, 'SEL')).n, exp = (await said(o.page, 'EXP')).n;
  await o.page.keyboard.press('Space');
  await o.page.keyboard.press('Enter');
  await o.page.keyboard.press('ContextMenu');
  await o.page.waitForTimeout(700);
  // the menu key of some systems sends only a context menu event, with the pointer nowhere
  await graph(o.page).dispatchEvent('contextmenu', { button: 0, clientX: 0, clientY: 0 });
  await o.page.waitForTimeout(400);
  const s = await said(o.page, 'SEL');
  assert.ok(s.n === sel || (s.kind === null && s.ids === null), `nothing chose the hidden node: ${JSON.stringify(s)}`);
  assert.equal((await said(o.page, 'EXP')).n, exp, 'Enter expanded no node');
  await o.page.keyboard.press('Escape');
  await run(o.page, 'g/hide: none true');
  await graph(o.page).focus();
  const n = (await said(o.page, 'SEL')).n;
  await o.page.keyboard.press('Space');
  await o.page.waitForTimeout(400);
  assert.equal((await said(o.page, 'SEL')).n, n, 'the focus left the node when it was hidden, and does not come back with it');
  await o.page.keyboard.press('ArrowLeft');
  await o.page.keyboard.press('Space');
  const got = await next(o.page, 'SEL', n);
  assert.equal(got.kind, 'node', 'an arrow takes a node again');
  assert.deepEqual(clean(o), []);
});

test('+ and - zoom, 0 fits; Tab goes out of the graph', async () => {
  const o = await fresh();
  const s0 = await four(o.page);
  const d0 = dist(node(s0, 'red'), node(s0, 'green'));
  await tabIn(o.page);
  await o.page.keyboard.press('-');
  await o.page.waitForTimeout(600);
  const s1 = await shot(graph(o.page));
  const d1 = dist(node(s1, 'red'), node(s1, 'green'));
  assert.ok(d1 < d0 * 0.95, `- zooms out: ${d0} -> ${d1}`);
  await o.page.keyboard.press('+');
  await o.page.keyboard.press('+');
  await o.page.waitForTimeout(600);
  const s2 = await shot(graph(o.page));
  const d2 = dist(node(s2, 'red'), node(s2, 'green'));
  assert.ok(d2 > d1 * 1.05, `+ zooms in: ${d1} -> ${d2}`);
  await o.page.keyboard.press('0');
  await o.page.waitForTimeout(800);
  const s3 = await shot(graph(o.page));
  assert.ok(Math.abs(dist(node(s3, 'red'), node(s3, 'green')) - d0) < d0 * 0.05, '0 fits the graph as fit did');
  await o.page.keyboard.press('Tab');
  assert.equal(await focusIn(graph(o.page)), false, 'Tab goes out');
});

test('the focused node has a focus ring, and a screen reader hears its caption, labels and edges', async () => {
  const o = await fresh();
  const s0 = await four(o.page);
  const b = node(s0, 'blue');
  const around = { x: b.minx - 10, y: b.miny - 10, w: b.w + 20, h: b.h + 20 };
  const plain = await inkIn(s0, around);
  await tabIn(o.page);
  await o.page.keyboard.press('ArrowLeft');
  await o.page.keyboard.press('ArrowLeft');
  await o.page.keyboard.press('ArrowLeft');
  await o.page.keyboard.press('ArrowRight');
  await o.page.waitForTimeout(400);
  const ringed = await inkIn(await shot(graph(o.page)), around);
  assert.ok(ringed.ink > plain.ink + 20, `a ring around the focused node: ${plain.ink} -> ${ringed.ink}`);
  const heard = await until(async () => { const t = await liveText(o.page); return /Road bike/.test(t) ? t : undefined; }, 3000, 'live region names the focused node');
  assert.match(heard, /Bike/);
  assert.match(heard, /\b3\b/, `node 2 has three edges: ${heard}`);
  await o.page.keyboard.press('ArrowLeft');
  await until(async () => /Ada Lovelace/.test(await liveText(o.page)), 3000, 'heard again when the focus moves');
  await o.page.keyboard.press('Space');
  await o.page.waitForTimeout(300);
  assert.match(await liveText(o.page), /Ada Lovelace/);
});

test('a screen reader names the graph by its first text; the second is what it says when it has no nodes', async () => {
  const o = await fresh();
  const named = o.page.getByRole('application', { name: 'Workshop', exact: true });
  assert.equal(await named.count(), 1, 'one graph named Workshop');
  assert.equal(await named.getAttribute('aria-roledescription'), 'graph');
  assert.equal(await named.evaluate(e => (e as unknown as { empty: string }).empty), 'Nothing here yet');
});

// ---------- rows that cannot be drawn ----------

test('rows that cannot be drawn are left out and the console says which; the rest is drawn', async () => {
  const o = await fresh();
  await run(o.page, `g/nodes: [
      #(labels: [Customer] name: "No id here")
      #(id: 1 labels: [Customer] name: "Ada")
      #(id: 77 labels: [Bike] name: "First 77")
      #(id: 77 labels: [Repair] name: "Second 77")
    ]
    g/edges: [#(id: 88 type: LINK from: 1 to: 999) #(id: 89 type: LINK from: 1 to: 77)] true`);
  const p = await settled(o.page, 2);
  assert.deepEqual(p.map(x => x[0]).sort(), [1, 77]);
  const s = await shot(graph(o.page));
  node(s, 'red');
  node(s, 'blue');
  assert.equal(ofHue(s, 'green').filter(x => x.n > 30).length, 0, 'the second node with id 77 is left out');
  const said = o.console.join('\n');
  assert.match(said, /77/, said);
  assert.match(said, /88|999/, said);
  assert.ok(o.console.length >= 3, `one message for each row left out: ${said}`);
  assert.ok(!o.console.some(m => m.startsWith('pageerror')), said);
});

test('1 and "1" are two ids', async () => {
  const o = await fresh();
  await run(o.page, `g/nodes: [#(id: 1 labels: [Customer] name: "Number") #(id: "1" labels: [Bike] name: "Text")]
    g/edges: [#(id: 5 type: LINK from: "1" to: 1)] true`);
  const p = await settled(o.page, 2);
  assert.deepEqual(p.map(x => JSON.stringify(x[0])).sort(), ['"1"', '1']);
  const s = await shot(graph(o.page));
  node(s, 'red');
  node(s, 'blue');
  assert.deepEqual(clean(o), []);
});

test('ids past 2^53 stay exact: two of them that a JavaScript number would make one are two nodes, given back as set', async () => {
  const o = await fresh();
  // 2^53 + 1 rounds to 2^53 as a JavaScript number
  await run(o.page, `g/nodes: [#(id: 9007199254740993 labels: [Customer] name: "Odd") #(id: 9007199254740992 labels: [Bike] name: "Even")]
    g/edges: [#(id: 9007199254740999 type: LINK from: 9007199254740993 to: 9007199254740992)]
    g/positions: [[9007199254740993 -100 0 true] [9007199254740992 100 0 true]] true`);
  await settled(o.page, 2);
  assert.deepEqual(await run(o.page, 'collect [foreach p g/positions [keep rejoin [form first p " " form second p]]]'),
    ['9007199254740993 -100', '9007199254740992 100']);
  await tabIn(o.page);
  const n = (await said(o.page, 'SEL')).n;
  await o.page.keyboard.press('ArrowLeft');
  await o.page.keyboard.press('Space');
  await next(o.page, 'SEL', n);
  const t = await o.page.getByText(/^SEL \d+/).innerText();
  assert.match(t, /\|9007199254740993$/, `on-select got the id as set: ${t}`);
  assert.deepEqual(clean(o), []);
});

// ---------- the layout ----------

test('the same nodes and edges get the same layout every time', async () => {
  let o = await fresh();
  await run(o.page, 'four');
  const a = await settled(o.page, 4);
  await run(o.page, 'g/nodes: [] g/edges: [] true');
  await o.page.waitForTimeout(500);
  await run(o.page, 'four');
  await o.page.waitForTimeout(500);
  const b = await settled(o.page, 4);
  o = await fresh();
  await run(o.page, 'four');
  const c = await settled(o.page, 4);
  const key = (ps: Pos[]) => [...ps].sort((x, y) => Number(x[0]) - Number(y[0]));
  assert.deepEqual(key(b), key(a));
  assert.deepEqual(key(c), key(a));
});

test('setting nodes again with the same ids moves nothing; taking one away leaves the rest where they are', async () => {
  const o = await fresh();
  await run(o.page, 'four');
  const p0 = await settled(o.page, 4);
  await run(o.page, `act g 'fit  true`);
  await o.page.waitForTimeout(500);
  const s0 = await shot(graph(o.page));
  await run(o.page, 'n: copy/deep four-nodes  n/1/name: "Ada Byron"  g/nodes: n  g/edges: copy/deep four-edges  true');
  await o.page.waitForTimeout(1500);
  assert.deepEqual(await positions(o.page), p0);
  const s1 = await shot(graph(o.page));
  for (const h of ['red', 'blue', 'green', 'orange']) assert.ok(dist(inFace(s0, node(s0, h)), inFace(s1, node(s1, h))) < 1.5, `${h} did not move (half a pixel is where the page put the face)`);
  await run(o.page, 'g/nodes: copy/deep copy/part four-nodes 3  g/edges: copy/deep copy/part four-edges 2  true');
  await o.page.waitForTimeout(2000);
  const p2 = await positions(o.page);
  for (const id of [1, 2, 3]) {
    const was = posOf(p0, id)!, is = posOf(p2!, id)!;
    assert.ok(Math.abs(was[1] - is[1]) < 0.01 && Math.abs(was[2] - is[2]) < 0.01, `node ${id}: ${JSON.stringify(was)} -> ${JSON.stringify(is)}`);
  }
  const s2 = await shot(graph(o.page));
  assert.equal(ofHue(s2, 'orange').filter(x => x.n > 30).length, 0, 'node 4 is gone');
});

test('a new node joined to one grows next to it', async () => {
  const o = await fresh();
  await run(o.page, 'four');
  await settled(o.page, 4);
  await run(o.page, `append g/nodes #(id: 5 labels: [] name: "New")  append g/edges #(id: 13 type: LINK from: 3 to: 5)
    g/nodes: g/nodes  g/edges: g/edges  true`);
  const p = await settled(o.page, 5);
  const at = (id: number) => { const q = posOf(p, id)!; return { x: q[1], y: q[2] }; };
  assert.ok(dist(at(5), at(3)) < dist(at(5), at(1)), `node 5 is nearer node 3 than node 1: ${JSON.stringify(p)}`);
  assert.ok(dist(at(5), at(3)) < dist(at(5), at(4)), `node 5 is nearer node 3 than node 4: ${JSON.stringify(p)}`);
});

test('nodes set from inside on-expand are added, and the pinned nodes stay', async () => {
  const o = await fresh();
  const s = await four(o.page);
  await run(o.page, 'grow: true');
  const n = (await said(o.page, 'EXP')).n;
  const gr = node(s, 'green');
  await o.page.mouse.dblclick(gr.x, gr.y);
  await next(o.page, 'EXP', n);
  const p = await settled(o.page, 5);
  assert.ok(posOf(p, 103), 'the new node has a place');
  for (const want of CROSS) assert.deepEqual(posOf(p, want[0]), want);
  assert.deepEqual(clean(o), []);
});

test('nodes set from inside on-select take effect with no error', async () => {
  const o = await fresh();
  const s = await four(o.page);
  await run(o.page, 'thin: true');
  const n = (await said(o.page, 'SEL')).n;
  const or = node(s, 'orange');
  await o.page.mouse.click(or.x, or.y);
  await next(o.page, 'SEL', n);
  await until(async () => (await run(o.page, 'length? g/nodes')) === 3, 3000, 'node 4 taken away');
  await o.page.waitForTimeout(800);
  const s1 = await shot(graph(o.page));
  assert.equal(ofHue(s1, 'orange').filter(x => x.n > 30).length, 0);
  node(s1, 'red');
  assert.deepEqual(clean(o), []);
});

// ---------- cost and motion ----------

test('a graph nobody touches costs nothing: no frames and no work once it is still', async () => {
  const o = await fresh();
  await run(o.page, 'four');
  await settled(o.page, 4);
  await o.page.waitForTimeout(500);
  const a = await cost(o.page);
  await o.page.waitForTimeout(1000);
  const b = await cost(o.page);
  assert.equal(b.frames - a.frames, 0, 'no animation frames asked for');
  assert.ok(b.busy - a.busy < 0.05, `the main thread rests: ${b.busy - a.busy}s of work in a second`);
});

test('with motion off the nodes are shown where they settle, with no movement on the way', async () => {
  const o = await fresh({ reducedMotion: 'reduce' });
  await run(o.page, 'four');
  const first = await until(async () => {
    const s = await shot(graph(o.page));
    const found = ['red', 'blue', 'green', 'orange'].every(h => ofHue(s, h).some(p => p.n > 30));
    return found ? s : undefined;
  }, 10000, 'the four nodes shown');
  await settled(o.page, 4);
  await o.page.waitForTimeout(300);
  const last = await shot(graph(o.page));
  for (const h of ['red', 'blue', 'green', 'orange']) assert.ok(dist(inFace(first, node(first, h)), inFace(last, node(last, h))) < 2, `${h} was shown where it settled`);
  const a = await cost(o.page);
  await o.page.waitForTimeout(1000);
  assert.equal((await cost(o.page)).frames - a.frames, 0);
});
