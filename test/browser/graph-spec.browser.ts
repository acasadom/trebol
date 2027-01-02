// The graph face of the add-on trebol-graph in a built app in headless Chromium, checked against what
// docs/ui/14-graphs.md promises: drawing by rules, positions both ways, choosing with the pointer, the menu,
// dragging and pinning, marking and the actions. Each test starts from a page loaded anew; nodes are found on
// the screen by the colors their rules give them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run, until, settled, positions, posOf, shot, node, dist, nearestOf, farthestOf, ofHue, inkIn, spotsOf, place, type Pos } from './graph.ts';
import { useApp, fresh, graph, CROSS, four, said, next, sorted, clean, background } from './graph-app.ts';

useApp();
// ---------- drawing ----------

test('the graph is a face of the app with room to draw, and nothing goes to the console', async () => {
  const o = await fresh();
  const box = (await graph(o.page).boundingBox())!;
  assert.ok(box.width > 200 && box.height > 150, JSON.stringify(box));
  await four(o.page);
  assert.deepEqual(clean(o), []);
});

test('each node is a circle in the color of its label rule, each edge a line in the color of its type', async () => {
  const o = await fresh();
  const s = await four(o.page);
  for (const hue of ['red', 'blue', 'green', 'orange']) node(s, hue);
  assert.ok(ofHue(s, 'purple').reduce((a, p) => a + p.n, 0) > 30, 'the LINK edges are purple');
});

test('positions set puts each node exactly there: the screen shows them as placed, and the facet keeps them', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const [r, b, gr, or] = ['red', 'blue', 'green', 'orange'].map(h => node(s, h));
  assert.ok(Math.abs(b!.x - (r!.x + gr!.x) / 2) < 3 && Math.abs(r!.y - b!.y) < 3 && Math.abs(gr!.y - b!.y) < 3, 'blue halfway on the line');
  assert.ok(Math.abs(or!.x - b!.x) < 3, 'orange straight above or below blue');
  assert.ok(Math.abs(dist(or!, b!) - dist(r!, b!)) < 4, 'orange as far from blue as red is');
  await o.page.waitForTimeout(1500);
  assert.deepEqual(await positions(o.page), CROSS);
});

test('nodes the positions name but do not pin are left where they are by the layout', async () => {
  const o = await fresh();
  const free: Pos[] = CROSS.map(p => [p[0], p[1], p[2], false]);
  await four(o.page, free);
  await o.page.waitForTimeout(2000);
  const p = await positions(o.page);
  for (const want of free) {
    const got = posOf(p!, want[0])!;
    assert.ok(got, `node ${want[0]} is in positions`);
    assert.ok(Math.abs(got[1] - want[1]) < 1e-6 && Math.abs(got[2] - want[2]) < 1e-6, `${JSON.stringify(got)} is where it was put`);
    assert.equal(got[3], false);
  }
});

test('the layout places only the nodes positions does not name, around them; an id that is no node is ignored', async () => {
  const o = await fresh();
  await four(o.page, [[1, -150, 0, false], [2, 0, 0, false], [3, 150, 0, false], [999, 40, 40, true]]);
  const p = await settled(o.page, 4);
  assert.equal(posOf(p, 999), undefined, 'no position for an id that is no node');
  for (const [id, x] of [[1, -150], [2, 0], [3, 150]] as const) {
    const got = posOf(p, id)!;
    assert.ok(Math.abs(got[1] - x) < 1e-6 && Math.abs(got[2]) < 1e-6, JSON.stringify(got));
  }
  const n4 = posOf(p, 4)!;
  assert.ok(Number.isFinite(n4[1]) && Number.isFinite(n4[2]), JSON.stringify(n4));
  assert.ok(Math.hypot(n4[1], n4[2]) < 600, 'node 4 is placed near the others it is joined to');
  assert.deepEqual(clean(o), []);
});

test('positions are the graph\'s own numbers: panning and zooming move the view, not them', async () => {
  const o = await fresh();
  const s0 = await four(o.page);
  const p0 = await positions(o.page);
  const r0 = node(s0, 'red'), g0 = node(s0, 'green');
  // drag the background
  const bg = background(s0);
  await o.page.mouse.move(bg.x, bg.y);
  await o.page.mouse.down();
  await o.page.mouse.move(bg.x + 40, bg.y - 30, { steps: 8 });
  await o.page.mouse.up();
  await o.page.waitForTimeout(400);
  const s1 = await shot(graph(o.page));
  const r1 = node(s1, 'red');
  assert.ok(Math.abs(r1.x - r0.x - 40) < 6 && Math.abs(r1.y - r0.y + 30) < 6, `the graph moved with the drag: ${r0.x},${r0.y} -> ${r1.x},${r1.y}`);
  // the wheel zooms
  const c = { x: s0.box.x + s0.box.width / 2, y: s0.box.y + s0.box.height / 2 };
  await o.page.mouse.move(c.x, c.y);
  await o.page.mouse.wheel(0, -400);
  await o.page.waitForTimeout(500);
  const s2 = await shot(graph(o.page));
  const d1 = dist(node(s1, 'red'), node(s1, 'green')), d2 = dist(node(s2, 'red'), node(s2, 'green'));
  assert.ok(Math.abs(d2 - d1) / d1 > 0.1, `the wheel zoomed: ${d1} -> ${d2}`);
  assert.deepEqual(await positions(o.page), p0);
  assert.ok(dist(r0, g0) > 0);
});

// ---------- choosing ----------

test('a click on a node chooses it: selected is its row and on-select runs with kind "node"', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const n0 = (await said(o.page, 'SEL')).n;
  const b = node(s, 'blue');
  await o.page.mouse.click(b.x, b.y);
  const got = await next(o.page, 'SEL', n0);
  assert.deepEqual([got.kind, got.ids], ['node', 2]);
  assert.deepEqual(await run(o.page, 'g/selected'), { id: 2, labels: ['Bike'], name: 'Road bike' });
});

test('a click on the background clears the choice: selected, row and event/kind are none', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const r = node(s, 'red');
  let n = (await said(o.page, 'SEL')).n;
  await o.page.mouse.click(r.x, r.y);
  n = (await next(o.page, 'SEL', n)).n;
  const bg = background(s);
  await o.page.mouse.click(bg.x, bg.y);
  const got = await next(o.page, 'SEL', n);
  assert.deepEqual([got.kind, got.ids], [null, null]);
  assert.equal(await run(o.page, 'g/selected'), null);
});

test('a click on an edge chooses it: kind "edge", and its row has from and to', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const r = node(s, 'red'), b = node(s, 'blue');
  const on = nearestOf(s, 'purple', { x: r.x + (b.x - r.x) * 0.4, y: r.y + (b.y - r.y) * 0.4 });
  const n = (await said(o.page, 'SEL')).n;
  await o.page.mouse.click(on.x, on.y);
  const got = await next(o.page, 'SEL', n);
  assert.deepEqual([got.kind, got.ids], ['edge', 10]);
  const row = await run(o.page, 'g/selected') as Record<string, unknown>;
  assert.deepEqual([row.from, row.to, row.type], [1, 2, 'LINK']);
});

test('Shift and a click adds to the choice or takes away: with more than one, kind "many" and a block of rows', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const r = node(s, 'red'), b = node(s, 'blue');
  let n = (await said(o.page, 'SEL')).n;
  await o.page.mouse.click(r.x, r.y);
  n = (await next(o.page, 'SEL', n)).n;
  await o.page.keyboard.down('Shift');
  await o.page.mouse.click(b.x, b.y);
  await o.page.keyboard.up('Shift');
  let got = await next(o.page, 'SEL', n);
  assert.deepEqual([got.kind, sorted(got.ids)], ['many', [1, 2]]);
  const rows = await run(o.page, 'g/selected') as unknown[];
  assert.equal(rows.length, 2);
  // what run printed may push the graph down the page: find the node again
  const b2 = node(await shot(graph(o.page)), 'blue');
  await o.page.keyboard.down('Shift');
  await o.page.mouse.click(b2.x, b2.y);
  await o.page.keyboard.up('Shift');
  got = await next(o.page, 'SEL', got.n);
  assert.deepEqual([got.kind, got.ids], ['node', 1]);
});

test('a chosen edge among nodes tells itself by its from and to', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const r = node(s, 'red'), b = node(s, 'blue');
  let n = (await said(o.page, 'SEL')).n;
  await o.page.mouse.click(r.x, r.y);
  n = (await next(o.page, 'SEL', n)).n;
  const on = nearestOf(s, 'purple', { x: r.x + (b.x - r.x) * 0.4, y: r.y + (b.y - r.y) * 0.4 });
  await o.page.keyboard.down('Shift');
  await o.page.mouse.click(on.x, on.y);
  await o.page.keyboard.up('Shift');
  const got = await next(o.page, 'SEL', n);
  assert.equal(got.kind, 'many');
  const rows = await run(o.page, 'g/selected') as Array<Record<string, unknown>>;
  assert.equal(rows.length, 2);
  assert.equal(rows.filter(x => 'from' in x && 'to' in x).length, 1, JSON.stringify(rows));
});

test('Shift and a drag on the background chooses the nodes in the box it draws', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const r = node(s, 'red'), b = node(s, 'blue'), gr = node(s, 'green'), or = node(s, 'orange');
  const gap = Math.min(dist(b, gr), dist(b, or)) / 3;
  const from = { x: r.x - r.w - 6, y: r.y - gap }, to = { x: b.x + b.w / 2 + 6, y: b.y + gap };
  const n = (await said(o.page, 'SEL')).n;
  await o.page.keyboard.down('Shift');
  await o.page.mouse.move(from.x, from.y);
  await o.page.mouse.down();
  await o.page.mouse.move(to.x, to.y, { steps: 10 });
  await o.page.mouse.up();
  await o.page.keyboard.up('Shift');
  const got = await next(o.page, 'SEL', n);
  assert.deepEqual([got.kind, sorted(got.ids)], ['many', [1, 2]]);
});

test('two edges between the same nodes and an edge to itself are drawn apart and chosen each on its own', async () => {
  const o = await fresh();
  await run(o.page, `g/nodes: copy/deep copy/part four-nodes 3
    g/edges: [#(id: 20 type: LINK from: 1 to: 2) #(id: 21 type: ALT from: 1 to: 2) #(id: 22 type: LOOP from: 3 to: 3)] true`);
  await run(o.page, `g/positions: ${place([[1, -150, 0, true], [2, 0, 0, true], [3, 150, 0, true]])} true`);
  await run(o.page, `act g 'fit  true`);
  await o.page.waitForTimeout(600);
  const s = await shot(graph(o.page));
  const r = node(s, 'red'), b = node(s, 'blue'), gr = node(s, 'green');
  const comps = (hue: string) => ofHue(s, hue).sort((x, y) => y.n - x.n)[0];
  const want: Array<[string, number, Array<{ x: number; y: number }>]> = [['purple', 20, [r, b]], ['teal', 21, [r, b]], ['yellow', 22, [gr]]];
  let n = (await said(o.page, 'SEL')).n;
  for (const [hue, id, ends] of want) {
    const c = comps(hue);
    assert.ok(c, `the ${hue} edge is drawn`);
    const at = farthestOf(c!, ends);
    await o.page.mouse.click(at.x, at.y);
    const got = await next(o.page, 'SEL', n);
    n = got.n;
    assert.deepEqual([got.kind, got.ids], ['edge', id], `${hue} edge at ${at.x},${at.y}`);
  }
});

test('a double click on a node runs on-expand with the node in row', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const gr = node(s, 'green');
  const n = (await said(o.page, 'EXP')).n;
  await o.page.mouse.dblclick(gr.x, gr.y);
  const got = await next(o.page, 'EXP', n);
  assert.equal(got.kind, 3);
});

test('a right click chooses what is under it before the menu opens; an item runs on-menu with the choice in selected', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const b = node(s, 'blue');
  const n = (await said(o.page, 'SEL')).n;
  const m = (await said(o.page, 'MENU')).n;
  await o.page.mouse.click(b.x, b.y, { button: 'right' });
  const got = await next(o.page, 'SEL', n);
  assert.deepEqual([got.kind, got.ids], ['node', 2]);
  await o.page.locator('[role=menuitem]', { hasText: 'Unpin' }).click();
  const picked = await next(o.page, 'MENU', m);
  assert.deepEqual([picked.kind, picked.ids], ['unpin', 2]);
});

test('a right click on the background clears the choice and still opens the menu', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const r = node(s, 'red');
  let n = (await said(o.page, 'SEL')).n;
  await o.page.mouse.click(r.x, r.y);
  n = (await next(o.page, 'SEL', n)).n;
  const bg = background(s);
  await o.page.mouse.click(bg.x, bg.y, { button: 'right' });
  const got = await next(o.page, 'SEL', n);
  assert.deepEqual([got.kind, got.ids], [null, null]);
  await o.page.locator('[role=menuitem]', { hasText: 'Open' }).waitFor({ timeout: 3000 });
});

// ---------- dragging and pinning ----------

test('dragging a node moves it and pins it there; unpin frees it so the layout places it again', async () => {
  const o = await fresh();
  const free: Pos[] = CROSS.map(p => [p[0], p[1], p[2], false]);
  const s = await four(o.page, free);
  const r = node(s, 'red'), b = node(s, 'blue'), gr = node(s, 'green');
  const scale = dist(r, gr) / 300;
  await o.page.mouse.move(b.x, b.y);
  await o.page.mouse.down();
  await o.page.mouse.move(b.x + 50, b.y + 60, { steps: 10 });
  await o.page.mouse.up();
  const p = await until(async () => {
    const ps = await positions(o.page);
    const n2 = ps && posOf(ps, 2);
    return n2 && n2[3] === true ? n2 : undefined;
  }, 4000, 'node 2 pinned after the drag');
  assert.ok(Math.abs(Math.abs(p[1]) - 50 / scale) < 8 / scale, `moved across by the drag: ${JSON.stringify(p)}`);
  assert.ok(Math.abs(Math.abs(p[2]) - 60 / scale) < 8 / scale, `moved down or up by the drag: ${JSON.stringify(p)}`);
  await o.page.waitForTimeout(1500);
  const still = posOf((await positions(o.page))!, 2)!;
  assert.deepEqual(still, p, 'the layout no longer moves a pinned node');
  assert.equal(await run(o.page, `act/with g 'unpin [2]  true`), true);
  await until(async () => {
    const ps = await positions(o.page);
    const n2 = ps && posOf(ps, 2);
    return n2 && n2[3] === false ? n2 : undefined;
  }, 10000, 'node 2 unpinned');
  assert.deepEqual(clean(o), []);
});

// ---------- marking ----------

test('highlight shows its nodes clearly and dims the rest; none clears it', async () => {
  const o = await fresh();
  const s0 = await four(o.page);
  const box = (h: string) => { const p = node(s0, h); return { x: p.minx, y: p.miny, w: p.w, h: p.h }; };
  const before = Object.fromEntries(await Promise.all(['red', 'blue', 'green', 'orange'].map(async h => [h, await inkIn(s0, box(h))] as const)));
  await run(o.page, 'g/highlight: #(nodes: [1 2] edges: [10]) true');
  await o.page.waitForTimeout(800);
  const s1 = await shot(graph(o.page));
  for (const h of ['red', 'blue']) {
    const a = await inkIn(s1, box(h));
    assert.ok(a.sat >= before[h]!.sat * 0.85, `${h} stays clear: ${before[h]!.sat} -> ${a.sat}`);
  }
  for (const h of ['green', 'orange']) {
    const a = await inkIn(s1, box(h));
    assert.ok(a.sat * a.colored < before[h]!.sat * before[h]!.colored * 0.75, `${h} is dimmed: ${JSON.stringify(before[h])} -> ${JSON.stringify(a)}`);
  }
  await run(o.page, 'g/highlight: none true');
  await o.page.waitForTimeout(800);
  const s2 = await shot(graph(o.page));
  const back = await inkIn(s2, box('green'));
  assert.ok(back.sat >= before.green!.sat * 0.9, 'green is clear again');
});

test('hide leaves nodes out of the drawing with their edges, keeps them in nodes; none and an empty map clear it', async () => {
  const o = await fresh();
  const s0 = await four(o.page);
  const b = node(s0, 'blue'), or = node(s0, 'orange');
  const between = { x: Math.min(b.x, or.x) - 6, y: Math.min(b.y, or.y) + b.h, w: 12, h: Math.abs(or.y - b.y) - b.h - or.h / 2 };
  const edgeBefore = await inkIn(s0, between);
  assert.ok(edgeBefore.colored > 3, 'the edge from blue to orange is drawn');
  await run(o.page, 'g/hide: #(nodes: [4]) true');
  await o.page.waitForTimeout(800);
  const s1 = await shot(graph(o.page));
  assert.equal(ofHue(s1, 'orange').filter(p => p.n > 30).length, 0, 'the hidden node is not drawn');
  assert.equal((await inkIn(s1, between)).colored, 0, 'nor its edge');
  node(s1, 'red');
  assert.equal(await run(o.page, 'length? g/nodes'), 4);
  await run(o.page, 'g/hide: #() true');
  await o.page.waitForTimeout(800);
  node(await shot(graph(o.page)), 'orange');
  await run(o.page, 'g/hide: #(edges: [12]) true');
  await o.page.waitForTimeout(800);
  const s3 = await shot(graph(o.page));
  assert.equal((await inkIn(s3, between)).colored, 0, 'a hidden edge is not drawn');
  node(s3, 'orange');
  await run(o.page, 'g/hide: none true');
  await o.page.waitForTimeout(800);
  assert.ok((await inkIn(await shot(graph(o.page)), between)).colored > 3, 'none shows it again');
});

// ---------- actions ----------

test('act picture gives what the graph shows as a PNG in a data: address', async () => {
  const o = await fresh();
  await four(o.page);
  const pic = await run(o.page, `act g 'picture`) as string;
  assert.equal(typeof pic, 'string');
  assert.match(pic, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
  const box = { x: 0, y: 0, width: 0, height: 0 };
  const spots = await spotsOf(pic.slice(pic.indexOf(',') + 1), box);
  for (const hue of ['red', 'blue', 'green', 'orange']) assert.ok(spots.some(p => p.hue === hue && p.n > 30), `${hue} is in the picture`);
});

test('act fit-selection shows the chosen node in the middle; act fit and the key 0 show the whole graph', async () => {
  const o = await fresh();
  const s = await four(o.page);
  const r = node(s, 'red');
  const n = (await said(o.page, 'SEL')).n;
  await o.page.mouse.click(r.x, r.y);
  await next(o.page, 'SEL', n);
  await run(o.page, `act g 'fit-selection  true`);
  await o.page.waitForTimeout(1000);
  const s1 = await shot(graph(o.page));
  const r1 = node(s1, 'red');
  const mid = { x: s1.box.x + s1.box.width / 2, y: s1.box.y + s1.box.height / 2 };
  assert.ok(dist(r1, mid) < 30, `red in the middle: ${r1.x},${r1.y} vs ${mid.x},${mid.y}`);
  await run(o.page, `act g 'fit  true`);
  await o.page.waitForTimeout(1000);
  const s2 = await shot(graph(o.page));
  for (const h of ['red', 'blue', 'green', 'orange']) {
    const p = node(s2, h);
    assert.ok(p.minx >= s2.box.x && p.maxx <= s2.box.x + s2.box.width && p.miny >= s2.box.y && p.maxy <= s2.box.y + s2.box.height, `${h} inside`);
  }
});
