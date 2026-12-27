// A gradient pen laid along a straight flat or upright line covers what the line draws: decided on the numbers
// the picture shows, spanning the stroke an arc or a curve draws (not its whole ellipse or its control points),
// and for any number of points. A box or an ellipse with no height and no pen draws nothing.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;

function draw(src: string): El[] {
  const r = drawSvg(b(src));
  assert.equal(r.error, null, `${src.slice(0, 60)}: draws`);
  return r.kids;
}

function all(els: El[]): El[] {
  return els.flatMap(e => [e, ...all(e.kids)]);
}

const shapes = (els: El[]): El[] => els.filter(e => e.tag !== 'defs');

/** The gradient a shape's pen points at. */
function penOf(els: El[], shape: El): El {
  const id = /^url\(#([^)]+)\)$/.exec(shape.attrs['stroke'] ?? '')?.[1];
  assert.ok(id, `${shape.tag} has a gradient pen: ${shape.attrs['stroke']}`);
  const g = all(els).find(e => e.attrs['id'] === id);
  assert.ok(g, `#${id} is in the picture`);
  return g;
}

/** Where a linear gradient laid in the drawing's own numbers starts and ends along x. */
function spanX(g: El): [number, number] {
  assert.equal(g.attrs['gradientUnits'], 'userSpaceOnUse', 'laid in the drawing\'s own numbers');
  const [a, c] = [Number(g.attrs['x1']), Number(g.attrs['x2'])];
  return [Math.min(a, c), Math.max(a, c)];
}

const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= 0.05, `${what}: ${got}, should be ${want}`);

describe('a line whose height rounds away', () => {
  test('a line far flatter than the picture shows gets a gradient along it, as a flat one does', () => {
    const els = draw('pen linear red blue line 0x0 100x0.004');
    const line = shapes(els)[0]!;
    assert.equal(line.attrs['points'], '0,0 100,0');
    const [x0, x1] = spanX(penOf(els, line));
    near(x0, 0, 'start'); near(x1, 100, 'end');
  });

  test('a box and an ellipse far flatter than the picture shows are drawn, their pen along them', () => {
    for (const src of ['pen linear red blue box 0x0 100x0.004', 'pen linear red blue ellipse 0x0 100x0.004']) {
      const els = draw(src);
      const s = shapes(els)[0]!;
      const h = s.tag === 'rect' ? s.attrs['height'] : s.attrs['ry'];
      assert.ok(Number(h) > 0, `${src}: has a height to draw (${h})`);
      const [x0, x1] = spanX(penOf(els, s));
      near(x0, 0, `${src}: start`); near(x1, 100, `${src}: end`);
    }
  });
});

describe('a gradient pen on a flat arc or curve', () => {
  test('a flat arc gets the gradient across the stroke it draws, not its whole ellipse', () => {
    const els = draw('pen linear red blue arc 50x50 40x0 0 90');
    const [x0, x1] = spanX(penOf(els, shapes(els)[0]!));
    near(x0, 50, 'start'); near(x1, 90, 'end');
  });

  test('a flat arc that sweeps past a side reaches that side', () => {
    const els = draw('pen linear red blue arc 50x50 40x0 -45 270');
    const [x0, x1] = spanX(penOf(els, shapes(els)[0]!));
    near(x0, 10, 'start'); near(x1, 90, 'end');
  });

  test('a closed flat arc reaches its middle too', () => {
    const els = draw('pen linear red blue arc 50x50 40x0 0 45 closed');
    const [x0, x1] = spanX(penOf(els, shapes(els)[0]!));
    near(x0, 50, 'start'); near(x1, 90, 'end');
  });

  test('a flat curve gets the gradient across the stroke it draws, not its control points', () => {
    const els = draw('pen linear red blue curve 0x0 200x0 100x0');
    const [x0, x1] = spanX(penOf(els, shapes(els)[0]!));
    near(x0, 0, 'start'); near(x1, 400 / 3, 'end');
  });

  test('a flat curve through four points too', () => {
    const els = draw('pen linear red blue curve 0x0 -100x0 200x0 100x0');
    const [x0, x1] = spanX(penOf(els, shapes(els)[0]!));
    // where the curve itself reaches, sampled finely
    const at = (t: number) => -300 * t * (1 - t) ** 2 + 600 * t * t * (1 - t) + 100 * t ** 3;
    let lo = 0, hi = 0;
    for (let k = 0; k <= 10000; k++) { const v = at(k / 10000); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    near(x0, lo, 'start'); near(x1, hi, 'end');
  });
});

describe('a line through very many points', () => {
  test('a gradient line through 150000 points draws without an error', () => {
    const pairs = Array.from({ length: 150000 }, (_, k) => `${k}x0`).join(' ');
    const els = draw(`pen linear red blue line ${pairs}`);
    const [x0, x1] = spanX(penOf(els, shapes(els)[0]!));
    near(x0, 0, 'start'); near(x1, 149999, 'end');
  });
});

describe('a box or an ellipse with no height and no pen', () => {
  test('draws nothing of its fill, stretched or not', () => {
    for (const src of [
      'fill-pen red pen off box 0x0 100x0', 'fill-pen red pen off scale 1 10000 box 0x0 100x0',
      'fill-pen red pen off ellipse 0x0 100x0', 'fill-pen red pen off scale 1 10000 ellipse 0x0 0x100',
      'fill-pen red pen off circle 50x50 40 0',
    ]) {
      const s = all(shapes(draw(src))).find(e => e.tag === 'rect' || e.tag === 'ellipse')!;
      const sides = s.tag === 'rect' ? [s.attrs['width'], s.attrs['height']] : [s.attrs['rx'], s.attrs['ry']];
      assert.ok(sides.includes('0'), `${src}: no side to fill (${sides})`);
    }
  });
});
