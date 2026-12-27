// Edges of the draw dialect, written from docs/reference/draw.md: a gradient with no points on a shape whose box
// has no height or no width, a box or an ellipse with no height or no width, a drawing with such a shape moving
// to a sloped one, and clips under transforms. Outcomes are read as an SVG renderer reads the elements: which
// gradient paints a shape, and where along it a point of the shape falls.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El, type Spread } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import { inverse } from '../src/host/draw-matrix.ts';
import { all, parseTransform, apply, region, inBox, type Pt } from './draw-clip-helpers.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const draw = (src: string, spread?: Spread, ids?: string) => drawSvg(b(src), spread, ids);
const NOT_SHAPES = ['defs', 'g', 'clipPath', 'filter', 'stop', 'linearGradient', 'radialGradient', 'mask'];

/** The shapes a drawing paints, in order, outside defs. */
function shapesOf(els: El[]): El[] {
  return all(els.filter(e => e.tag !== 'defs')).filter(e => !NOT_SHAPES.includes(e.tag) && !e.tag.startsWith('fe'));
}

/** Draws without an error, every attribute a finite number where it is one, ids unique, every url resolving. */
function ok(src: string, spread?: Spread, ids?: string): El[] {
  const r = draw(src, spread, ids);
  assert.equal(r.error, null, `${src.slice(0, 80)}: draws without an error`);
  sane(r.kids, src);
  return r.kids;
}

function sane(els: El[], what: string): void {
  const every = all(els);
  for (const e of every) for (const [k, v] of Object.entries(e.attrs)) {
    assert.ok(!/NaN|Infinity/.test(v), `${what.slice(0, 80)}: ${e.tag} ${k}=${v} is a number`);
  }
  const ids = every.map(e => e.attrs['id']).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, `${what.slice(0, 80)}: ids unique`);
  for (const e of every) for (const v of Object.values(e.attrs)) {
    const m = /url\(#([^)]+)\)/.exec(v);
    if (m) assert.ok(ids.includes(m[1]!), `${what.slice(0, 80)}: url(#${m[1]}) resolves`);
  }
}

const byId = (els: El[], id: string): El => {
  const e = all(els).find(x => x.attrs['id'] === id);
  assert.ok(e, `#${id} is in the drawing`);
  return e;
};

const nums = (s: string): number[] => (s.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);

/** The box of a shape's geometry, in its own user space (no stroke). Control points of curves count. */
function bbox(e: El): { x: number; y: number; w: number; h: number } {
  const n = (k: string) => Number(e.attrs[k] ?? 0);
  let xs: number[] = [], ys: number[] = [];
  if (e.tag === 'rect') { xs = [n('x'), n('x') + n('width')]; ys = [n('y'), n('y') + n('height')]; }
  else if (e.tag === 'ellipse') { xs = [n('cx') - n('rx'), n('cx') + n('rx')]; ys = [n('cy') - n('ry'), n('cy') + n('ry')]; }
  else if (e.tag === 'circle') { xs = [n('cx') - n('r'), n('cx') + n('r')]; ys = [n('cy') - n('r'), n('cy') + n('r')]; }
  else if (e.tag === 'line') { xs = [n('x1'), n('x2')]; ys = [n('y1'), n('y2')]; }
  else {
    const v = nums(e.attrs['points'] ?? e.attrs['d'] ?? '');
    for (let k = 0; k + 1 < v.length; k += 2) { xs.push(v[k]!); ys.push(v[k + 1]!); }
  }
  assert.ok(xs.length > 0, `${e.tag} has geometry`);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Where its points start and end, for shapes given by points. */
function ends(e: El): [Pt, Pt] {
  const v = nums(e.attrs['points'] ?? e.attrs['d'] ?? '');
  return [[v[0]!, v[1]!], [v.at(-2)!, v.at(-1)!]];
}

const frac = (v: string | undefined, dflt: number, obb: boolean): number => {
  if (v === undefined) return dflt;
  if (v.endsWith('%')) { assert.ok(obb, 'a percent only in the box of the shape'); return Number(v.slice(0, -1)) / 100; }
  return Number(v);
};

/**
 * Where a point of a shape (in the shape's own user space) falls along the gradient that paints its pen or fill:
 * 0 at the gradient's start, 1 at its end (padded). `null` when the gradient paints nothing, as SVG paints
 * nothing with a gradient across the box of a shape that has no width or no height.
 */
function along(els: El[], shape: El, prop: 'stroke' | 'fill', p: Pt): number | null {
  const m = /^url\(#([^)]+)\)$/.exec(shape.attrs[prop] ?? '');
  assert.ok(m, `${shape.tag} ${prop} is a gradient: ${shape.attrs[prop]}`);
  const g = byId(els, m[1]!);
  assert.ok(g.tag === 'linearGradient' || g.tag === 'radialGradient', `#${m[1]} is a gradient`);
  const stops = g.kids.length > 0 ? g.kids : byId(els, (g.attrs['href'] ?? g.attrs['xlink:href'] ?? '#').slice(1)).kids;
  assert.ok(stops.length >= 2, `#${m[1]} has its stops`);
  const obb = (g.attrs['gradientUnits'] ?? 'objectBoundingBox') === 'objectBoundingBox';
  let q: Pt = p;
  if (obb) {
    const bb = bbox(shape);
    if (bb.w === 0 || bb.h === 0) return null;
    q = [(p[0] - bb.x) / bb.w, (p[1] - bb.y) / bb.h];
  }
  if (g.attrs['gradientTransform']) q = apply(inverse(parseTransform(g.attrs['gradientTransform'])), q);
  const pad = (t: number) => Math.min(1, Math.max(0, t));
  if (g.tag === 'linearGradient') {
    const x1 = frac(g.attrs['x1'], 0, obb), y1 = frac(g.attrs['y1'], 0, obb);
    const x2 = frac(g.attrs['x2'], 1, obb), y2 = frac(g.attrs['y2'], 0, obb);
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    if (l2 === 0) return 1;
    return pad(((q[0] - x1) * dx + (q[1] - y1) * dy) / l2);
  }
  const cx = frac(g.attrs['cx'], 0.5, obb), cy = frac(g.attrs['cy'], 0.5, obb), r = frac(g.attrs['r'], 0.5, obb);
  assert.equal(g.attrs['fx'] ?? g.attrs['cx'], g.attrs['cx'], 'no focal point in these checks');
  if (r === 0) return 1;
  return pad(Math.hypot(q[0] - cx, q[1] - cy) / r);
}

const near = (got: number | null, want: number, what: string, eps = 0.02) => {
  assert.ok(got !== null, `${what}: the gradient paints (got nothing)`);
  assert.ok(Math.abs(got - want) <= eps, `${what}: at ${got}, should be at ${want}`);
};
const mid = (a: Pt, c: Pt): Pt => [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];

/** A linear pen runs from one end to the other: one end at 0, the other at 1, the middle at 0.5. */
function runsAlong(els: El[], shape: El, prop: 'stroke' | 'fill', a: Pt, c: Pt, what: string, leftToRight = false): void {
  const ta = along(els, shape, prop, a), tc = along(els, shape, prop, c);
  assert.ok(ta !== null && tc !== null, `${what}: the gradient paints (got ${ta}, ${tc})`);
  if (leftToRight) { near(ta, 0, `${what}: left end`); near(tc, 1, `${what}: right end`); }
  else assert.ok(Math.abs(ta - tc) > 0.98, `${what}: ends at ${ta} and ${tc}, should be 0 and 1`);
  near(along(els, shape, prop, mid(a, c)), 0.5, `${what}: middle`);
}

/** A radial pen spreads from the middle of the line to its ends. */
/** A linear pen on an upright line of the given thickness runs left to right across it, all along it. */
function acrossUpright(els: El[], shape: El, x: number, w: number, y0: number, y1: number, what: string): void {
  for (const y of [y0, (y0 + y1) / 2, y1]) {
    near(along(els, shape, 'stroke', [x - w / 2, y]), 0, `${what}: left edge at ${y}`);
    near(along(els, shape, 'stroke', [x + w / 2, y]), 1, `${what}: right edge at ${y}`);
  }
}

function spreadsFromMiddle(els: El[], shape: El, a: Pt, c: Pt, what: string): void {
  near(along(els, shape, 'stroke', mid(a, c)), 0, `${what}: middle`);
  near(along(els, shape, 'stroke', a), 1, `${what}: one end`);
  near(along(els, shape, 'stroke', c), 1, `${what}: other end`);
}

/** The one shape of a drawing given as source, and the drawing. */
function one(src: string, spread?: Spread): { els: El[]; s: El } {
  const els = ok(src, spread);
  const ss = shapesOf(els);
  assert.equal(ss.length, 1, `${src}: one shape`);
  return { els, s: ss[0]! };
}

describe('a gradient with no points on a straight flat or upright line', () => {
  test('a linear pen on a flat line runs left to right along its length', () => {
    const { els, s } = one('pen linear red blue line 0x10 100x10');
    runsAlong(els, s, 'stroke', [0, 10], [100, 10], 'flat', true);
  });

  test('a linear pen on a flat line paints across the whole thickness of the line', () => {
    const { els, s } = one('pen linear red blue line-width 10 line 0x10 100x10');
    for (const y of [5.5, 10, 14.5]) near(along(els, s, 'stroke', [25, y]), 0.25, `flat, 10 thick, at 25x${y}`);
  });

  test('a linear pen on an upright line runs left to right across the line\'s thickness, the same all along it', () => {
    // the box it takes is the line's length by its thickness; a linear gradient runs across it left to right
    const { els, s } = one('pen linear red blue line-width 6 line 10x0 10x100');
    for (const y of [0, 50, 100]) {
      near(along(els, s, 'stroke', [7, y]), 0, `upright, left edge at ${y}`);
      near(along(els, s, 'stroke', [10, y]), 0.5, `upright, middle at ${y}`);
      near(along(els, s, 'stroke', [13, y]), 1, `upright, right edge at ${y}`);
    }
  });

  test('a radial pen spreads from the middle of a flat or upright line to its ends', () => {
    let r = one('pen radial red blue line 0x10 100x10');
    spreadsFromMiddle(r.els, r.s, [0, 10], [100, 10], 'flat radial');
    r = one('pen radial red blue line-width 4 line 10x0 10x100');
    spreadsFromMiddle(r.els, r.s, [10, 0], [10, 100], 'upright radial');
  });

  test('a flat line drawn right to left, or at negative points, is covered end to end', () => {
    let r = one('pen linear red blue line 100x10 0x10');
    runsAlong(r.els, r.s, 'stroke', [0, 10], [100, 10], 'right to left');
    r = one('pen linear red blue line -50x-10 50x-10');
    runsAlong(r.els, r.s, 'stroke', [-50, -10], [50, -10], 'negative points', true);
  });

  test('a flat line through more points, a flat curve and a flat polygon get it too, their box having no height', () => {
    for (const src of ['pen linear red blue line 0x10 50x10 100x10', 'pen linear red blue curve 0x10 50x10 100x10',
      'pen linear red blue curve 0x10 30x10 60x10 100x10', 'pen linear red blue polygon 0x10 50x10 100x10',
      'pen linear red blue triangle 0x10 50x10 100x10']) {
      const { els, s } = one(src);
      runsAlong(els, s, 'stroke', [0, 10], [100, 10], src, true);
    }
    const { els, s } = one('pen linear red blue line 10x0 10x50 10x100');
    acrossUpright(els, s, 10, 1, 0, 100, 'upright through three points');
  });

  test('a line of no length at all draws without an error and with plain numbers', () => {
    ok('pen linear red blue line 10x10 10x10');
    ok('pen radial red blue line-width 0 line 10x10 10x10');
    ok('pen linear red blue line-width 0 line 0x10 100x10');
  });

  test('a very long flat line, and one drawn tiny under a scale, is covered end to end', () => {
    let r = one('pen linear red blue line 0x10 1000000000x10');
    runsAlong(r.els, r.s, 'stroke', [0, 10], [1e9, 10], 'long', true);
    r = one('pen linear red blue scale 0.000001 0.000001 line 0x10 100000000x10');
    runsAlong(r.els, r.s, 'stroke', [0, 10], [1e8, 10], 'tiny under scale', true);
  });

  test('moved, turned and scaled, a flat line keeps the gradient along it in its own space', () => {
    for (const src of ['pen linear red blue translate 30x40 line 0x10 100x10', 'pen linear red blue rotate 30 line 0x10 100x10',
      'pen linear red blue rotate 90 50x50 line 0x10 100x10', 'pen linear red blue scale 2 3 line 0x10 100x10',
      'pen linear red blue push [translate 5x5 push [rotate 45 scale 0.5 0.5 line 0x10 100x10]]',
      'push [pen linear red blue translate 5x5 line 0x10 100x10]']) {
      const { els, s } = one(src);
      runsAlong(els, s, 'stroke', [0, 10], [100, 10], src, true);
    }
  });

  test('on a stretched canvas a flat line spreads, and its gradient with it', () => {
    let r = one('pen linear red blue line 0x10 100x10', { x: 2, y: 1 });
    const [a, c] = ends(r.s);
    assert.deepEqual([a, c], [[0, 10], [200, 10]], 'the line is spread across');
    runsAlong(r.els, r.s, 'stroke', a, c, 'stretched flat', true);
    r = one('pen linear red blue line 10x0 10x100', { x: 3, y: 1 });
    const [u] = ends(r.s);
    assert.equal(u[0], 30, 'the upright line is spread across');
    acrossUpright(r.els, r.s, 30, 1, 0, 100, 'stretched upright');
    r = one('pen radial red blue line 0x10 100x10', { x: 2, y: 1 });
    spreadsFromMiddle(r.els, r.s, [0, 10], [200, 10], 'stretched radial');
  });

  test('a sloped line and a box with height keep the gradient across their box', () => {
    let r = one('pen linear red blue line 0x0 100x20');
    runsAlong(r.els, r.s, 'stroke', [0, 0], [100, 20], 'sloped', true);
    r = one('pen off fill-pen linear red blue box 0x0 100x20');
    runsAlong(r.els, r.s, 'fill', [0, 10], [100, 10], 'box', true);
    r = one('pen off fill-pen radial red blue box 0x0 100x20');
    near(along(r.els, r.s, 'fill', [50, 10]), 0, 'radial box middle');
    near(along(r.els, r.s, 'fill', [100, 10]), 1, 'radial box right edge');
  });

  test('a gradient with points runs between them, as given, on a flat line too', () => {
    let r = one('pen linear red blue 0x0 50x0 line 0x10 100x10');
    near(along(r.els, r.s, 'stroke', [25, 10]), 0.5, 'between given points');
    near(along(r.els, r.s, 'stroke', [100, 10]), 1, 'past the end it keeps the end color');
    r = one('pen radial red blue 0x10 10 line 0x10 100x10');
    near(along(r.els, r.s, 'stroke', [5, 10]), 0.5, 'radial at given center and radius');
    near(along(r.els, r.s, 'stroke', [50, 10]), 1, 'radial past its radius');
    r = one('pen linear red blue 0x0 50x0 line 0x10 100x10', { x: 2, y: 1 });
    near(along(r.els, r.s, 'stroke', [50, 10]), 0.5, 'given points spread when stretched');
  });
});

describe('a box or an ellipse with no height or no width', () => {
  /** Drawn by its pen as a line: a pen, and geometry a renderer draws a stroke for. */
  function drawnAsLine(src: string): { els: El[]; s: El } {
    const r = one(src);
    assert.notEqual(r.s.attrs['stroke'] ?? 'none', 'none', `${src}: has a pen`);
    if (r.s.tag === 'rect') assert.ok(Number(r.s.attrs['width']) > 0 && Number(r.s.attrs['height']) > 0, `${src}: a rect of no size draws nothing: ${r.s.attrs['width']}x${r.s.attrs['height']}`);
    if (r.s.tag === 'ellipse') assert.ok(Number(r.s.attrs['rx']) > 0 && Number(r.s.attrs['ry']) > 0, `${src}: an ellipse of no size draws nothing: ${r.s.attrs['rx']}x${r.s.attrs['ry']}`);
    if (r.s.tag === 'circle') assert.ok(Number(r.s.attrs['r']) > 0, `${src}: a circle of no radius draws nothing`);
    return r;
  }

  test('a box with no height, no width, or with round corners is still drawn by its pen', () => {
    for (const src of ['box 0x10 100x10', 'box 10x0 10x100', 'box 0x10 100x10 5', 'pen red line-width 4 box 0x10 100x10',
      'fill-pen blue box 0x10 100x10'])
      drawnAsLine(src);
  });

  test('an ellipse with no height or no width, and a circle with a second radius of 0, are still drawn by their pen', () => {
    for (const src of ['ellipse 0x10 100x0', 'ellipse 10x0 0x100', 'circle 50x10 50 0', 'circle 10x50 0 50'])
      drawnAsLine(src);
  });

  test('stretched, moved or tiny, a box with no height is still drawn', () => {
    one('box 0x10 100x10', { x: 2, y: 1 });
    for (const src of ['translate 10x10 box 0x10 100x10', 'rotate 45 box 0x10 100x10', 'scale 0.000001 0.000001 box 0x10 100000000x10'])
      drawnAsLine(src);
  });

  test('with a gradient pen, a box or an ellipse with no height or no width paints it along its length', () => {
    let r = drawnAsLine('pen linear red blue box 0x10 100x10');
    runsAlong(r.els, r.s, 'stroke', [0, 10], [100, 10], 'flat box', true);
    r = drawnAsLine('pen linear red blue line-width 4 box 10x0 10x100');
    acrossUpright(r.els, r.s, 10, 4, 0, 100, 'upright box');
    r = drawnAsLine('pen linear red blue ellipse 0x10 100x0');
    runsAlong(r.els, r.s, 'stroke', [0, 10], [100, 10], 'flat ellipse', true);
    r = drawnAsLine('pen linear red blue ellipse 10x0 0x100');
    acrossUpright(r.els, r.s, 10, 1, 0, 100, 'upright ellipse');
    r = drawnAsLine('pen radial red blue box 0x10 100x10');
    spreadsFromMiddle(r.els, r.s, [0, 10], [100, 10], 'flat box radial');
    r = drawnAsLine('pen radial red blue circle 50x10 50 0');
    spreadsFromMiddle(r.els, r.s, [0, 10], [100, 10], 'flat circle radial');
  });

  test('stretched, a flat box with a gradient pen spreads and its gradient with it', () => {
    const { els, s } = one('pen linear red blue box 0x10 100x10', { x: 2, y: 1 });
    runsAlong(els, s, 'stroke', [0, 10], [200, 10], 'stretched flat box', true);
  });

  test('a gradient fill on a box with no height draws without an error, by its pen', () => {
    drawnAsLine('fill-pen linear red blue box 0x10 100x10');
    drawnAsLine('fill-pen radial red blue ellipse 0x10 100x0');
  });
});

describe('gradients drawn many times', () => {
  const gradients = (els: El[]) => all(els).filter(e => e.tag === 'linearGradient' || e.tag === 'radialGradient');

  test('the same drawing drawn twice is the same; two canvases never share an id', () => {
    const src = 'pen linear red blue line 0x10 100x10 box 0x10 100x10 pen radial red blue line 10x0 10x100';
    assert.deepEqual(draw(src, undefined, 'c1').kids, draw(src, undefined, 'c1').kids);
    const a = ok(src, undefined, 'a'), c = ok(src, undefined, 'b');
    const ids = (els: El[]) => all(els).map(e => e.attrs['id']).filter(Boolean);
    assert.deepEqual(ids(a).filter(x => ids(c).includes(x)), []);
  });

  test('the same flat line drawn twice uses one gradient', () => {
    const els = ok('pen linear red blue line 0x10 100x10 line 0x10 100x10');
    const [s1, s2] = shapesOf(els);
    assert.equal(s1!.attrs['stroke'], s2!.attrs['stroke']);
  });

  test('a thousand flat lines: each painted along its length, ids unique, and gradients no more than lines', () => {
    const src = 'pen linear red blue ' + Array.from({ length: 1000 }, (_, k) => `line 0x${k} 100x${k}`).join(' ');
    const els = ok(src);
    const ss = shapesOf(els);
    assert.equal(ss.length, 1000);
    for (const k of [0, 1, 499, 999]) runsAlong(els, ss[k]!, 'stroke', [0, k], [100, k], `line ${k}`, true);
    assert.ok(gradients(els).length <= 1001, `gradients: ${gradients(els).length}`);
  });

  test('a thousand of the same flat line share their gradient', () => {
    const els = ok('pen linear red blue ' + 'line 0x10 100x10 '.repeat(1000));
    assert.ok(gradients(els).length <= 3, `gradients: ${gradients(els).length}`);
    const ss = shapesOf(els);
    for (const s of [ss[0]!, ss[999]!]) runsAlong(els, s, 'stroke', [0, 10], [100, 10], 'shared', true);
  });

  test('a thousand flat lines each in its own push and move are each painted along their length', () => {
    const els = ok('pen linear red blue ' + Array.from({ length: 1000 }, (_, k) => `push [translate 0x${k} line 0x10 100x10]`).join(' '));
    const ss = shapesOf(els);
    for (const k of [0, 999]) runsAlong(els, ss[k]!, 'stroke', [0, 10], [100, 10], `pushed ${k}`, true);
    assert.ok(gradients(els).length <= 1001, `gradients: ${gradients(els).length}`);
  });
});

describe('a drawing with a gradient pen moving between flat and sloped', () => {
  /** The tags and attribute names of a tree, which must match for the drawing to move. */
  // how many gradients the defs hold may hang on the numbers (a flat line needs its own); the rest must match
  const form = (els: El[]): unknown => els.filter(e => e.tag !== 'linearGradient' && e.tag !== 'radialGradient')
    .map(e => [e.tag, Object.keys(e.attrs).sort(), form(e.kids)]);

  function moves(from: string, to: string, spread: Spread = { x: 1, y: 1 }): void {
    const a = b(from), c = b(to);
    const fromEls = ok(from, spread), toEls = ok(to, spread);
    const t = tweenTo(a, fromEls, c, spread);
    assert.ok(t !== null, `${from} -> ${to}: moves`);
    assert.deepEqual(form(fromEls), form(toEls), `${from} -> ${to}: the same shape of elements`);
    for (const part of [0.001, 0.25, 0.5, 0.75, 0.999]) {
      const els = tweenAt(t, part).els;
      sane(els, `${from} at ${part}`);
      for (const s of shapesOf(els)) {
        const prop = (s.attrs['stroke'] ?? '').startsWith('url') ? 'stroke' : 'fill';
        if (!(s.attrs[prop] ?? '').startsWith('url')) continue;
        const bb = bbox(s);
        const l: Pt = [bb.x, bb.y + bb.h / 2], r: Pt = [bb.x + bb.w, bb.y + bb.h / 2];
        assert.ok(along(els, s, prop, l) !== null && along(els, s, prop, r) !== null, `${from} -> ${to} at ${part}: the gradient paints`);
      }
    }
    assert.deepEqual(tweenAt(t, 1).els, toEls, `${from} -> ${to}: ends on the new drawing`);
  }

  test('a flat line with a linear pen moves to a sloped one and back', () => {
    moves('pen linear red blue line 0x10 100x10', 'pen linear red blue line 0x0 100x20');
    moves('pen linear red blue line 0x0 100x20', 'pen linear red blue line 0x10 100x10');
  });

  test('an upright line, a radial pen, a thick line and a flat curve move too', () => {
    moves('pen linear red blue line 10x0 10x100', 'pen linear red blue line 0x0 20x100');
    moves('pen radial red blue line 0x10 100x10', 'pen radial red blue line 0x0 100x20');
    moves('pen linear red blue line-width 8 line 0x10 100x10', 'pen linear red blue line-width 8 line 0x0 100x20');
    moves('pen linear red blue curve 0x10 50x10 100x10', 'pen linear red blue curve 0x10 50x0 100x10');
  });

  test('a box and an ellipse with no height move to ones with height and back', () => {
    moves('pen linear red blue box 0x10 100x10', 'pen linear red blue box 0x0 100x20');
    moves('pen linear red blue box 0x0 100x20', 'pen linear red blue box 0x10 100x10');
    moves('pen radial red blue ellipse 0x10 100x0', 'pen radial red blue ellipse 0x0 100x20');
  });

  test('moved, stretched, or among other shapes, it still moves', () => {
    moves('pen linear red blue translate 10x10 rotate 30 line 0x10 100x10', 'pen linear red blue translate 10x10 rotate 30 line 0x0 100x20');
    moves('pen linear red blue line 0x10 100x10', 'pen linear red blue line 0x0 100x20', { x: 2, y: 1 });
    moves('pen linear red blue line 0x10 100x10 line 0x30 100x30 box 0x0 10x10', 'pen linear red blue line 0x0 100x20 line 0x30 100x30 box 0x0 10x10');
    moves('push [pen linear red blue line 0x10 100x10] pen radial red blue line 5x0 5x50', 'push [pen linear red blue line 0x0 100x20] pen radial red blue line 0x0 10x50');
  });

  test('a flat line and a shape with a box under one gradient pen move when the line turns sloped', () => {
    moves('pen linear red blue line 0x10 100x10 box 0x0 10x10', 'pen linear red blue line 0x0 100x20 box 0x0 10x10');
    moves('pen linear red blue box 0x0 10x10 line 0x10 100x10', 'pen linear red blue box 0x0 10x10 line 0x0 100x20');
    moves('pen linear red blue line 0x10 100x10 line 0x30 100x30', 'pen linear red blue line 0x0 100x20 line 0x30 100x30');
    moves('pen radial red blue line 0x10 100x10 circle 50x50 10', 'pen radial red blue line 0x0 100x20 circle 50x50 10');
  });

  test('a gradient with points on a line moving from flat to sloped moves', () => {
    moves('pen linear red blue 0x0 100x0 line 0x10 100x10', 'pen linear red blue 0x0 100x0 line 0x0 100x20');
  });
});

describe('clips under transforms', () => {
  const f = 'pen off fill-pen black';

  test('all but a box covers the whole canvas however small the shapes after it are drawn', () => {
    const big = 'box -40000000x-40000000 80000000x80000000';
    const outside = (p: Pt) => !inBox([0, 0], [10, 10])(p);
    region(`${f} clip 0x0 10x10 exclude scale 0.000001 0.000001 ${big}`, outside, { to: [100, 100] });
    region(`${f} clip 0x0 10x10 exclude push [scale 0.000001 0.000001 ${big}]`, outside, { to: [100, 100] });
    region(`${f} clip 0x0 10x10 exclude rotate 45 50x50 scale 0.000001 0.000001 ${big}`, outside, { to: [100, 100] });
    region(`${f} clip 0x0 10x10 exclude translate -1000x-1000 scale 0.000001 0.000001 box 960000000x960000000 1100000000x1100000000`, outside, { to: [100, 100] });
    region(`${f} clip 0x0 10x10 exclude scale 0.000001 0.000001 ${big}`, p => !inBox([0, 0], [20, 10])(p), { to: [200, 100], spread: { x: 2, y: 1 } });
    region(`${f} clip 0x0 10x10 exclude [scale 0.000001 0.000001 ${big}]`, outside, { to: [100, 100] });
  });

  test('all but a box put down under a scale, drawn smaller still, keeps the box where it was put', () => {
    region(`${f} scale 0.5 0.5 clip 0x0 20x20 exclude scale 0.000001 0.000001 box -40000000x-40000000 80000000x80000000`,
      p => !inBox([0, 0], [10, 10])(p), { to: [100, 100] });
  });

  test('two clips put under different moves, intersected, show what both cover', () => {
    const big = 'box -100x-100 100x100';
    // 10..30 x 0..20, then under translate 0x10: 0..20 x 10..30
    region(`${f} translate 10x0 clip 0x0 20x20 translate -10x10 clip 0x0 20x20 intersect ${big}`, inBox([10, 10], [20, 20]), { to: [40, 40], step: 1 });
    // 0..20 under scale 2, then 5..40 back at scale 1
    region(`${f} scale 2 2 clip 0x0 10x10 scale 0.5 0.5 clip 5x5 40x40 intersect ${big}`, inBox([5, 5], [20, 20]), { to: [40, 40], step: 1 });
    // a box turned a quarter about 20x20 lands at 30..40 x 0..10
    region(`${f} clip 25x0 35x40 rotate 90 20x20 clip 0x0 10x10 intersect ${big}`, inBox([30, 0], [35, 10]), { to: [40, 40], step: 1 });
    // nested pushes, each with its own move
    region(`${f} push [translate 10x0 clip 0x0 20x20 push [translate 0x10 clip -10x0 10x20 intersect ${big}]]`, inBox([10, 10], [20, 20]), { to: [40, 40], step: 1 });
    // stretched twice as wide
    region(`${f} translate 10x0 clip 0x0 20x20 translate -10x10 clip 0x0 20x20 intersect ${big}`, inBox([20, 10], [40, 20]), { to: [80, 40], step: 1, spread: { x: 2, y: 1 } });
  });

  test('two clips under different moves that do not meet show nothing', () => {
    const els = ok(`${f} translate 50x0 clip 0x0 10x10 translate -50x0 clip 0x0 10x10 intersect box -100x-100 100x100`);
    region(els, () => false, { to: [100, 100], step: 1 });
  });
});
