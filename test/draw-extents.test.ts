// A gradient pen laid along a straight flat or upright line covers what the line draws: decided on the numbers
// the picture shows, spanning the stroke an arc or a curve draws (not its whole ellipse or its control points),
// and for any number of points. A box or an ellipse with no height and no pen draws nothing.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';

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

describe('a line through very many points', () => {
  test('a gradient line through 150000 points draws without an error', () => {
    const pairs = Array.from({ length: 150000 }, (_, k) => `${k}x0`).join(' ');
    const els = draw(`pen linear red blue line ${pairs}`);
    const [x0, x1] = spanX(penOf(els, shapes(els)[0]!));
    near(x0, 0, 'start'); near(x1, 149999, 'end');
  });
});

