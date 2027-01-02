// The pure parts of trebol-graph, without a browser: the rows read into nodes and edges (warnings, bends, loops,
// degrees), the rules (colors, sizes, captions), the layout (seeded, deterministic, fixed bodies stay, new nodes
// start next to a neighbour) and the geometry (what is under a point, in a box, nearest in a direction, the fit).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readNodes, readEdges, applyRules, keyOf, field, hash, pick, PALETTE, type GNode, type GEdge, type Rules } from '../addons/graph/src/model.ts';
import { makeSim, tick, settle, running, seed, type Body } from '../addons/graph/src/layout.ts';
import { hitAt, inBox, nearestToward, fitView, pathOf, samples, toScreen, toGraph, type View } from '../addons/graph/src/geometry.ts';

const quiet = (): ((s: string) => void) => () => {};
const collect = (): { warn: (s: string) => void; said: string[] } => {
  const said: string[] = [];
  return { warn: s => said.push(s), said };
};

function nodesOf(ids: unknown[]): GNode[] {
  return readNodes(ids.map(id => ({ id })), new Map(), quiet());
}

function edgesOf(nodes: GNode[], pairs: Array<[unknown, unknown]>): GEdge[] {
  return readEdges(pairs.map(([from, to], i) => ({ id: `e${i}`, from, to, type: 'T' })), nodes, new Set(nodes.map(n => n.key)), quiet());
}

const all = (): boolean => true;

describe('graph model: nodes', () => {
  test('1 and "1" are two ids', () => {
    assert.notEqual(keyOf(1), keyOf('1'));
    assert.equal(keyOf(NaN), null);
    assert.equal(keyOf(null), null);
    assert.equal(keyOf(true), null);
  });

  test('rows that cannot be drawn are left out, each told', () => {
    const { warn, said } = collect();
    const ns = readNodes([{ id: 1 }, 5, [1], null, { name: 'x' }, { id: 1, name: 'dup' }, { id: '1' }], new Map(), warn);
    assert.deepEqual(ns.map(n => n.key), ['n1', 's1']);
    assert.equal(said.length, 5);
    assert.match(said[0]!, /a node is a map, so 5 is left out/);
    assert.match(said[3]!, /a node with no id/);
    assert.match(said[4]!, /another node had the id 1 first/);
  });

  test('a node that was there keeps its place and pin; labels keep only texts', () => {
    const old = new Map<string, GNode>();
    const [a] = readNodes([{ id: 'a' }], new Map(), quiet());
    a!.x = 40; a!.y = -7; a!.placed = true; a!.pinned = true;
    old.set(a!.key, a!);
    const [b] = readNodes([{ id: 'a', labels: ['P', 3, 'Q'] }], old, quiet());
    assert.equal(b!.x, 40);
    assert.equal(b!.y, -7);
    assert.equal(b!.placed, true);
    assert.equal(b!.pinned, true);
    assert.deepEqual(b!.labels, ['P', 'Q']);
  });

  test('a field is found without case', () => {
    assert.equal(field({ Name: 'x' }, 'name'), 'x');
    assert.equal(field({ name: 'a', NAME: 'b' }, 'name'), 'a');
    assert.equal(field({}, 'name'), undefined);
  });
});

describe('graph model: edges', () => {
  test('an edge to a never-known id warns, to a taken-away node goes silently', () => {
    const ns = nodesOf([1, 2]);
    const { warn, said } = collect();
    const es = readEdges([
      { id: 'a', from: 1, to: 2 },
      { id: 'b', from: 1, to: 3 },
      { id: 'c', from: 1, to: 9 },
      { id: 'd', from: 1 },
    ], ns, new Set(['n1', 'n2', 'n3']), warn);
    assert.deepEqual(es.map(e => e.key), ['sa']);
    assert.equal(said.length, 2);
    assert.match(said[0]!, /the edge "c" is left out: it goes from 1 to 9, and 9 is no node's id/);
    assert.match(said[1]!, /the edge "d" is left out/);
  });

  test('rows that are not maps, with no id or a repeated id, are told', () => {
    const ns = nodesOf([1, 2]);
    const { warn, said } = collect();
    const es = readEdges([{ id: 1, from: 1, to: 2 }, 'x', { from: 1, to: 2 }, { id: 1, from: 2, to: 1 }], ns, new Set(), warn);
    assert.equal(es.length, 1);
    assert.equal(said.length, 3);
    assert.match(said[2]!, /another edge had the id 1 first/);
  });

  test('a repeated id after a dropped edge still counts as first', () => {
    const ns = nodesOf([1, 2]);
    const { warn, said } = collect();
    const es = readEdges([{ id: 1, from: 1, to: 7 }, { id: 1, from: 1, to: 2 }], ns, new Set(), warn);
    assert.equal(es.length, 1);
    assert.equal(said.length, 1);
  });

  test('edges between the same two nodes bend apart, either way; an odd count keeps one straight', () => {
    const ns = nodesOf([1, 2]);
    const three = edgesOf(ns, [[1, 2], [2, 1], [1, 2]]);
    assert.deepEqual(three.map(e => e.bend), [0, 1, -1]);
    const two = edgesOf(ns, [[1, 2], [2, 1]]);
    assert.deepEqual(two.map(e => e.bend), [0.5, -0.5]);
    const four = edgesOf(ns, [[1, 2], [1, 2], [1, 2], [1, 2]]);
    assert.deepEqual(four.map(e => e.bend), [0.5, -0.5, 1.5, -1.5]);
    // no two of the same pair lie on each other
    ns[0]!.x = 0; ns[1]!.x = 100;
    const mids = four.map(e => pathOf(e, ns).mid);
    for (let i = 0; i < mids.length; i++) for (let j = i + 1; j < mids.length; j++) assert.ok(Math.hypot(mids[i]!.x - mids[j]!.x, mids[i]!.y - mids[j]!.y) > 5);
  });

  test('edges both ways with bends ±0.5 take opposite sides', () => {
    const ns = nodesOf([1, 2]);
    ns[1]!.x = 100;
    const [a, b] = edgesOf(ns, [[1, 2], [2, 1]]);
    assert.ok(pathOf(a!, ns).mid.y * pathOf(b!, ns).mid.y < 0);
  });

  test('loops count from 0 per node and add one to the degree', () => {
    const ns = nodesOf([1, 2]);
    const es = edgesOf(ns, [[1, 1], [1, 1], [2, 2], [1, 2]]);
    assert.deepEqual(es.map(e => e.loop), [0, 1, 0, 0]);
    assert.equal(ns[0]!.degree, 3);
    assert.equal(ns[1]!.degree, 2);
  });
});

describe('graph model: rules', () => {
  test('hash and pick are the same every time', () => {
    assert.equal(hash('Customer'), hash('Customer'));
    assert.equal(hash(''), 0x811c9dc5);
    assert.ok(PALETTE.includes(pick('x')));
  });

  test('two labels with no color get two palette colors', () => {
    const ns = readNodes([{ id: 1, labels: ['Customer'] }, { id: 2, labels: ['Bike'] }, { id: 3 }], new Map(), quiet());
    applyRules(null, ns, []);
    assert.match(ns[0]!.color, /^c:/);
    assert.notEqual(ns[0]!.color, ns[1]!.color);
    assert.equal(ns[2]!.color, '');
  });

  test('a label rule matches without case, the first written wins, color-by beats color', () => {
    const ns = readNodes([
      { id: 1, labels: ['person', 'Company'], team: 'a' },
      { id: 2, labels: ['Company'] },
      { id: 3, labels: ['Company'], team: 'a' },
    ], new Map(), quiet());
    const rules: Rules = { labels: ['Person', { color: 'teal', size: 20 }, 'Company', { color: 'amber', 'color-by': 'team' }] };
    applyRules(rules, ns, []);
    assert.equal(ns[0]!.color, 'teal');
    assert.equal(ns[0]!.r, 20);
    assert.equal(ns[1]!.color, 'amber');
    assert.equal(ns[2]!.color, `c:${pick(JSON.stringify('a'))}`);
    assert.equal(ns[1]!.r, 12);
  });

  test('size-by spreads the radius over the ends of its own nodes; one value or none keeps size', () => {
    const ns = readNodes([
      { id: 1, labels: ['P'], rank: 1 },
      { id: 2, labels: ['P'], rank: 5 },
      { id: 3, labels: ['P'], rank: 3 },
      { id: 4, labels: ['P'] },
      { id: 5, labels: ['Q'], rank: 100 },
      { id: 6, labels: ['Q'], rank: 100 },
    ], new Map(), quiet());
    applyRules({ labels: ['P', { 'size-by': ['rank', 8, 40] }, 'Q', { size: 9, 'size-by': ['rank', 8, 40] }] }, ns, []);
    assert.deepEqual(ns.map(n => n.r), [8, 40, 24, 12, 9, 9]);
  });

  test('captions: rule field, false for none, else name, title, id', () => {
    const ns = readNodes([
      { id: 1, title: 'T' },
      { id: 2, name: 'N', title: 'T' },
      { id: 3 },
      { id: 4, labels: ['X'], code: 7 },
      { id: 5, labels: ['Y'], name: 'hid' },
    ], new Map(), quiet());
    applyRules({ labels: ['X', { caption: 'code' }, 'Y', { caption: false }] }, ns, []);
    assert.deepEqual(ns.map(n => n.caption), ['T', 'N', '3', '7', '']);
    applyRules({ caption: 'title' }, ns, []);
    assert.deepEqual(ns.map(n => n.caption), ['T', 'T', '', '', '']);
  });

  test('edge rules by type without case; caption falls back to the type', () => {
    const ns = nodesOf([1, 2]);
    const es = readEdges([{ id: 1, from: 1, to: 2, type: 'WORKS_AT', since: 2020 }, { id: 2, from: 2, to: 1, type: 'KNOWS' }], ns, new Set(), quiet());
    applyRules({ types: ['works_at', { color: 'gray', caption: 'since' }] }, ns, es);
    assert.equal(es[0]!.color, 'gray');
    assert.equal(es[0]!.caption, '2020');
    assert.equal(es[1]!.color, '');
    assert.equal(es[1]!.caption, 'KNOWS');
  });
});

// ---------- layout ----------

type SBody = Body & { placed: boolean; key: string };

function bodies(n: number): SBody[] {
  return Array.from({ length: n }, (_, i) => ({ x: 0, y: 0, vx: 0, vy: 0, fixed: false, placed: false, key: `n${i}` }));
}

function ring(n: number): Array<[number, number]> {
  return Array.from({ length: n }, (_, i) => [i, (i + 1) % n] as [number, number]);
}

function laidOut(n: number, links: Array<[number, number]>, ticksPerFrame: number): SBody[] {
  const bs = bodies(n);
  seed(bs, links, hash);
  const sim = makeSim(bs, links, 1);
  while (running(sim)) for (let i = 0; i < ticksPerFrame && running(sim); i++) tick(sim);
  return bs;
}

describe('graph layout', () => {
  test('the same nodes and edges give the same places, however many ticks a frame runs', () => {
    const links = [...ring(30), [0, 15] as [number, number], [3, 3] as [number, number]];
    const a = laidOut(30, links, 1), b = laidOut(30, links, 7);
    assert.deepEqual(a.map(p => [p.x, p.y]), b.map(p => [p.x, p.y]));
  });

  test('it stops, every place finite, joined nodes near the spring length, no two on one spot', () => {
    const links = ring(12);
    const bs = bodies(12);
    seed(bs, links, hash);
    const sim = makeSim(bs, links, 1);
    settle(sim);
    assert.equal(running(sim), false);
    assert.ok(sim.ticks <= 600);
    for (const b of bs) assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y));
    for (const [s, t] of links) {
      const d = Math.hypot(bs[s]!.x - bs[t]!.x, bs[s]!.y - bs[t]!.y);
      assert.ok(d > 40 && d < 200, `edge ${s}-${t} is ${d}`);
    }
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) assert.ok(Math.hypot(bs[i]!.x - bs[j]!.x, bs[i]!.y - bs[j]!.y) > 10);
  });

  test('fixed bodies do not move; with all fixed it has no work', () => {
    const links = ring(6);
    const bs = bodies(6);
    seed(bs, links, hash);
    bs[2]!.fixed = true;
    bs[2]!.x = 500; bs[2]!.y = -300;
    const sim = makeSim(bs, links, 1);
    settle(sim);
    assert.equal(bs[2]!.x, 500);
    assert.equal(bs[2]!.y, -300);
    assert.equal(bs[2]!.vx, 0);
    for (const b of bs) b.fixed = true;
    assert.equal(running(makeSim(bs, links, 1)), false);
  });

  test('bodies on one spot are pushed apart', () => {
    const bs = bodies(5);
    for (const b of bs) b.placed = true;
    settle(makeSim(bs, [], 1));
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) assert.ok(Math.hypot(bs[i]!.x - bs[j]!.x, bs[i]!.y - bs[j]!.y) > 1);
  });

  test('a low alpha adjusts: it moves settled nodes little', () => {
    const links = ring(10);
    const bs = laidOut(10, links, 1);
    const before = bs.map(b => [b.x, b.y]);
    const extra = bodies(1)[0]!;
    extra.key = 'new';
    const more: SBody[] = [...bs, extra];
    const ls: Array<[number, number]> = [...links, [0, 10]];
    seed(more, ls, hash);
    settle(makeSim(more, ls, 0.3));
    const moved = Math.max(...bs.map((b, i) => Math.hypot(b.x - before[i]![0]!, b.y - before[i]![1]!)));
    assert.ok(moved < 80, `a settled node moved ${moved}`);
  });

  test('a new node starts next to a placed neighbour; a lone one on the spiral around the placed', () => {
    const bs = bodies(4);
    bs[0]!.placed = true; bs[0]!.x = 1000; bs[0]!.y = 1000;
    bs[1]!.placed = true; bs[1]!.x = 1100; bs[1]!.y = 1000;
    seed(bs, [[0, 2]], hash);
    assert.ok(Math.abs(Math.hypot(bs[2]!.x - 1000, bs[2]!.y - 1000) - 40) < 1e-9);
    assert.ok(Math.hypot(bs[3]!.x - 1050, bs[3]!.y - 1000) < 60);
    assert.ok(bs.every(b => b.placed));
  });

  test('a chain of new nodes grows from its placed end', () => {
    const bs = bodies(3);
    bs[0]!.placed = true; bs[0]!.x = 500; bs[0]!.y = 0;
    seed(bs, [[0, 1], [1, 2]], hash);
    assert.ok(Math.hypot(bs[1]!.x - 500, bs[1]!.y) < 41);
    assert.ok(Math.hypot(bs[2]!.x - bs[1]!.x, bs[2]!.y - bs[1]!.y) < 41);
  });

  test('a thousand nodes settle within the tick limit', () => {
    const n = 1000;
    const links: Array<[number, number]> = [];
    for (let i = 1; i < n; i++) links.push([i, Math.floor((i * 7919) % i)]);
    const bs = bodies(n);
    seed(bs, links, hash);
    const sim = makeSim(bs, links, 1);
    settle(sim);
    assert.ok(sim.ticks <= 600);
    assert.ok(bs.every(b => Number.isFinite(b.x) && Number.isFinite(b.y)));
  });
});

// ---------- geometry ----------

function placed(spots: Array<[number, number, number?]>): GNode[] {
  const ns = nodesOf(spots.map((_, i) => i));
  spots.forEach(([x, y, r], i) => { ns[i]!.x = x; ns[i]!.y = y; ns[i]!.r = r ?? 12; });
  return ns;
}

const ID: View = { k: 1, tx: 0, ty: 0 };

describe('graph geometry', () => {
  test('toScreen and toGraph undo each other', () => {
    const v: View = { k: 2.5, tx: 30, ty: -4 };
    const p = toScreen(v, 7, 9), g = toGraph(v, p.x, p.y);
    assert.ok(Math.abs(g.x - 7) < 1e-12 && Math.abs(g.y - 9) < 1e-12);
  });

  test('a node is hit within its rim and 3 px; the topmost (last) wins', () => {
    const ns = placed([[0, 0], [10, 0]]);
    assert.deepEqual(hitAt(ID, 5, 0, ns, [], all, all), { kind: 'node', i: 1 });
    assert.deepEqual(hitAt(ID, -14, 0, ns, [], all, all), { kind: 'node', i: 0 });
    assert.equal(hitAt(ID, -16, 0, ns, [], all, all), null);
    assert.deepEqual(hitAt(ID, 5, 0, ns, [], i => i === 0, all), { kind: 'node', i: 0 });
  });

  test('the 3 px slack is in screen pixels at any zoom', () => {
    const ns = placed([[0, 0]]);
    const v: View = { k: 4, tx: 0, ty: 0 };
    assert.ok(hitAt(v, 50, 0, ns, [], all, all) !== null);
    assert.equal(hitAt(v, 52, 0, ns, [], all, all), null);
  });

  test('an edge is hit within 6 px of its line, a hidden one never', () => {
    const ns = placed([[0, 0], [200, 0]]);
    const es = edgesOf(ns, [[0, 1]]);
    assert.deepEqual(hitAt(ID, 100, 5, ns, es, all, all), { kind: 'edge', i: 0 });
    assert.equal(hitAt(ID, 100, 8, ns, es, all, all), null);
    assert.equal(hitAt(ID, 100, 0, ns, es, all, () => false), null);
  });

  test('a bent edge is hit on its curve, not on the straight line', () => {
    const ns = placed([[0, 0], [200, 0]]);
    const es = edgesOf(ns, [[0, 1], [0, 1]]);
    const mid1 = pathOf(es[1]!, ns).mid;
    assert.deepEqual(hitAt(ID, mid1.x, mid1.y, ns, es, all, all), { kind: 'edge', i: 1 });
    const mid0 = pathOf(es[0]!, ns).mid;
    assert.deepEqual(hitAt(ID, mid0.x, mid0.y, ns, es, all, all), { kind: 'edge', i: 0 });
    assert.equal(hitAt(ID, 100, 0, ns, es, all, all), null);
  });

  test('a loop is hit on its circle above the node', () => {
    const ns = placed([[0, 0]]);
    const es = edgesOf(ns, [[0, 0], [0, 0]]);
    const p0 = pathOf(es[0]!, ns), p1 = pathOf(es[1]!, ns);
    assert.ok(p0.loop && p1.loop);
    assert.ok(p1.lr > p0.lr);
    assert.deepEqual(hitAt(ID, p1.mid.x, p1.mid.y, ns, es, all, all), { kind: 'edge', i: 1 });
    assert.deepEqual(hitAt(ID, p0.mid.x, p0.mid.y, ns, es, all, all), { kind: 'edge', i: 0 });
  });

  test('a path runs rim to rim, samples from end to end', () => {
    const ns = placed([[0, 0, 10], [100, 0, 20]]);
    const [e] = edgesOf(ns, [[0, 1]]);
    const p = pathOf(e!, ns);
    assert.ok(!p.loop);
    const pts = samples(p, 4);
    assert.equal(pts.length, 5);
    assert.ok(Math.abs(pts[0]!.x - 10) < 1e-9 && Math.abs(pts[4]!.x - 80) < 1e-9);
  });

  test('inBox takes the shown nodes whose centres are inside, either corner first', () => {
    const ns = placed([[0, 0], [50, 50], [200, 0]]);
    assert.deepEqual(inBox(ID, { x: 60, y: 60 }, { x: -10, y: -10 }, ns, all), [0, 1]);
    assert.deepEqual(inBox(ID, { x: -10, y: -10 }, { x: 60, y: 60 }, ns, i => i !== 0), [1]);
  });

  test('nearestToward: within 45 degrees, across counted double, -1 when none', () => {
    const ns = placed([[0, 0], [100, 0], [40, 20], [-50, 0], [10, 80], [35, 40]]);
    assert.equal(nearestToward(ns[0]!, 1, 0, ns, all), 2);
    assert.equal(nearestToward(ns[0]!, 1, 0, ns, i => i !== 2), 1);
    assert.equal(nearestToward(ns[0]!, -1, 0, ns, all), 3);
    assert.equal(nearestToward(ns[0]!, 0, 1, ns, all), 4);
    assert.equal(nearestToward(ns[0]!, 0, -1, ns, all), -1);
  });

  test('fitView centres the box and clamps the zoom', () => {
    const v = fitView(0, 0, 100, 50, 400, 300);
    const c = toScreen(v, 50, 25);
    assert.ok(Math.abs(c.x - 200) < 1e-9 && Math.abs(c.y - 150) < 1e-9);
    assert.equal(fitView(0, 0, 1, 1, 400, 300).k, 2);
    assert.equal(fitView(0, 0, 1e6, 1e6, 400, 300).k, 0.02);
    assert.equal(fitView(0, 0, 10, 10, 20, 20).k, 1);
  });
});
