// A drawing moving while how many gradients it needs changes (a flat line needs its own copy, sloped lines
// share one): every color it paints still points at a gradient of its own picture, and colors of gradients
// and shadows blend all the way instead of jumping at the end.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const spread = { x: 1, y: 1 };

function all(els: El[]): El[] {
  return els.flatMap(e => [e, ...all(e.kids)]);
}

/** The pictures of a move from one source to another at the given parts of the way. */
function frames(from: string, to: string, parts: number[]): El[][] {
  const t = tweenTo(b(from), drawSvg(b(from), spread).kids, b(to), spread);
  assert.ok(t !== null, `${from} -> ${to}: moves`);
  return parts.map(p => tweenAt(t, p).els);
}

/** Every url a picture points at is an element of that picture. */
function resolves(els: El[], what: string): void {
  const ids = new Set(all(els).map(e => e.attrs['id']).filter(Boolean));
  for (const e of all(els)) for (const [k, v] of Object.entries(e.attrs)) {
    const m = /url\(#([^)]+)\)/.exec(v);
    if (m) assert.ok(ids.has(m[1]), `${what}: ${e.tag} ${k}=${v} resolves`);
  }
}

/** The gradient a shape's attribute points at, in its own picture. */
function gradientOf(els: El[], shape: El, prop: string): El {
  const m = /^url\(#([^)]+)\)$/.exec(shape.attrs[prop] ?? '');
  assert.ok(m, `${shape.tag} ${prop} is a gradient: ${shape.attrs[prop]}`);
  const g = all(els).find(e => e.attrs['id'] === m[1]);
  assert.ok(g, `#${m[1]} is in the picture`);
  return g;
}

const shapes = (els: El[], tag: string): El[] => all(els.filter(e => e.tag !== 'defs')).filter(e => e.tag === tag);

describe('a move whose drawing needs another number of gradients', () => {
  test('a fill turning from a gradient to a color points at a gradient of its own picture until halfway', () => {
    const from = 'pen linear red blue line 0x0 100x50 fill-pen linear red blue box 0x0 10x10';
    const to = 'pen linear red blue line 0x0 100x50 fill-pen red pen blue box 0x0 10x10';
    const parts = [0.2, 0.4, 0.6, 0.8];
    const fs = frames(from, to, parts);
    fs.forEach((els, k) => resolves(els, `at ${parts[k]}`));
    for (const els of fs.slice(0, 2)) {
      const g = gradientOf(els, shapes(els, 'rect')[0]!, 'fill');
      assert.equal(g.kids.length, 2, 'the box keeps its two colors until halfway');
    }
    for (const els of fs.slice(2)) assert.ok(!shapes(els, 'rect')[0]!.attrs['fill']!.startsWith('url('), 'a color after halfway');
  });

  test('a fill turning from a color to a gradient points at a gradient of its own picture after halfway', () => {
    const from = 'pen linear red blue line 0x0 100x0 line 0x10 100x10 fill-pen red pen blue box 0x0 10x10';
    const to = 'pen linear red blue line 0x0 100x50 line 0x10 100x60 fill-pen linear red blue box 0x0 10x10';
    const parts = [0.2, 0.6, 0.8];
    frames(from, to, parts).forEach((els, k) => resolves(els, `at ${parts[k]}`));
  });

  test('the colors of a gradient blend on the way while flat lines turn sloped', () => {
    const from = 'pen linear red blue line 0x0 100x0 line 0x10 100x10';
    const to = 'pen linear green blue line 0x0 100x50 line 0x10 100x60';
    const [half] = frames(from, to, [0.5]);
    resolves(half!, 'halfway');
    for (const line of shapes(half!, 'polyline')) {
      const first = gradientOf(half!, line, 'stroke').kids[0]!.attrs['stop-color']!;
      assert.match(first, /color-mix/, `halfway the first color is red and green blended: ${first}`);
    }
  });

  test('the colors of a gradient blend on the way while sloped lines turn flat', () => {
    const from = 'pen linear green blue line 0x0 100x50 line 0x10 100x60';
    const to = 'pen linear red blue line 0x0 100x0 line 0x10 100x10';
    const [half] = frames(from, to, [0.5]);
    for (const line of shapes(half!, 'polyline')) {
      assert.match(gradientOf(half!, line, 'stroke').kids[0]!.attrs['stop-color']!, /color-mix/);
    }
  });

  test('the color of a shadow blends on the way while flat lines turn sloped', () => {
    const from = 'shadow 2x2 4 red pen linear red blue line 0x0 100x0 line 0x10 100x10';
    const to = 'shadow 2x2 4 blue pen linear red blue line 0x0 100x50 line 0x10 100x60';
    const [half] = frames(from, to, [0.5]);
    const flood = all(half!).find(e => e.attrs['flood-color'] !== undefined);
    assert.ok(flood, 'the shadow has a color');
    assert.match(flood.attrs['flood-color']!, /color-mix/, `halfway the shadow is red and blue blended: ${flood.attrs['flood-color']}`);
  });
});
