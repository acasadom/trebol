// Clipping in the draw dialect (src/host/draw-clip.ts): which part of the canvas shapes show in, as plain elements.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type Spread } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import { times, rotated, translated, IDENTITY } from '../src/host/draw-matrix.ts';
import { ok, region, inBox } from './draw-clip-helpers.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const draw = (src: string, spread?: Spread) => drawSvg(b(src), spread);

describe('draw clip', () => {
  test('all but a box covers the whole canvas even when the shapes are drawn very small', () => {
    // a canvas corner far away is farther still in the shapes' space: what is outside the box still shows
    region('pen off fill-pen black clip 0x0 10x10 exclude scale 0.000001 box 0x0 40000000x40000000', p => !inBox([0, 0], [10, 10])(p), { to: [40, 40] });
  });

  test('a clip keeps the shapes after it inside its box, in the canvas\'s space, spread when stretched', () => {
    const src = 'pen off fill-pen black clip 10x10 30x20 box 0x0 40x40';
    // stretched twice as wide: the box 10x10 30x20 sits at 20..60 across
    region(ok(src, { x: 2, y: 1 }), inBox([20, 10], [60, 20]), { to: [80, 40] });
  });

  test('shapes before the clip are not clipped, and the corners may come in any order', () => {
    const r = draw('box 0x0 4x4 clip 30x20 10x10 box 0x0 4x4');
    assert.equal(r.kids[1]!.attrs['clip-path'], undefined);
    assert.equal(r.kids[2]!.attrs['clip-path'], 'url(#tb-draw-1)');
    region('pen off fill-pen black clip 30x20 10x10 box 0x0 40x40', inBox([10, 10], [30, 20]), { to: [40, 40] });
  });

  test('with commands, only they are clipped; push keeps its own clip', () => {
    const r = draw('clip 0x0 10x10 [box 0x0 4x4] box 0x0 4x4 push [clip 0x0 5x5 line 0x0 1x1] line 0x0 1x1');
    assert.equal(r.kids[1]!.tag, 'g');
    assert.equal(r.kids[1]!.kids[0]!.attrs['clip-path'], 'url(#tb-draw-1)');
    assert.equal(r.kids[2]!.attrs['clip-path'], undefined);
    assert.equal(r.kids[3]!.kids[0]!.attrs['clip-path'], 'url(#tb-draw-2)');
    assert.equal(r.kids[4]!.attrs['clip-path'], undefined);
  });

  test('replace starts over; union joins the boxes; intersect keeps what both share', () => {
    const f = 'pen off fill-pen black';
    const big = 'box 0x0 40x40';
    region(`${f} clip 0x0 10x10 clip 20x20 30x30 replace ${big}`, inBox([20, 20], [30, 30]), { to: [40, 40] });
    region(`${f} clip 0x0 10x10 clip 20x20 30x30 union ${big}`, p => inBox([0, 0], [10, 10])(p) || inBox([20, 20], [30, 30])(p), { to: [40, 40] });
    region(`${f} clip 0x0 10x10 clip 5x5 30x30 intersect ${big}`, inBox([5, 5], [10, 10]), { to: [40, 40] });
  });

  test('exclude takes the box away and xor keeps what only one has, with clipPaths, never masks', () => {
    const f = 'pen off fill-pen black';
    const big = 'box 0x0 40x40';
    const r = draw(`${f} clip 0x0 10x10 clip 5x0 10x10 exclude ${big}`);
    assert.equal(r.kids[1]!.attrs['mask'], undefined);
    assert.equal(r.kids[0]!.kids.every(e => e.tag === 'clipPath'), true);
    region(`${f} clip 0x0 10x10 clip 5x0 10x10 exclude ${big}`, inBox([0, 0], [5, 10]), { to: [40, 40] });
    region(`${f} clip 0x0 10x10 clip 5x0 15x10 xor ${big}`, p => inBox([0, 0], [5, 10])(p) || inBox([10, 0], [15, 10])(p), { to: [40, 40] });
  });

  test('with no clip before, exclude keeps all but the box, and union keeps everything', () => {
    region('pen off fill-pen black clip 0x0 10x10 exclude box 0x0 40x40', p => !inBox([0, 0], [10, 10])(p), { to: [40, 40] });
    const all = draw('clip 0x0 10x10 union box 0x0 1x1');
    assert.equal(all.kids.length, 1);
    assert.equal(all.kids[0]!.attrs['clip-path'], undefined);
  });

  test('a clip stays where it was put when a transform comes after it', () => {
    // the shape is drawn 5 to the right; its clip stays at 0..10
    region('pen off fill-pen black clip 0x0 10x10 translate 5x0 box -5x0 35x40', inBox([0, 0], [10, 10]), { to: [40, 40] });
    // put down after the transform, the clip moves with it
    region('pen off fill-pen black translate 5x0 clip 0x0 10x10 box -5x0 35x40', inBox([5, 0], [15, 10]), { to: [40, 40] });
  });

  test('transforms compose as nested SVG groups do', () => {
    const m = times(translated(10, 0), rotated(90, null));
    // a point at 1x0 turns to 0x1, then moves to 10x1
    assert.deepEqual([m[0] * 1 + m[4], m[1] * 1 + m[5]].map(v => Math.round(v * 1e6) / 1e6), [10, 1]);
    assert.deepEqual(rotated(0, [5, 5]).map(v => Math.round(v * 1e6) / 1e6 + 0), IDENTITY);
  });

  test('text is clipped too, and a clip with a shadow keeps both', () => {
    const r = draw('shadow 0x2 clip 0x0 10x10 text 0x0 "a"');
    assert.ok(r.kids[1]!.attrs['filter']!.startsWith('url'));
    assert.ok(r.kids[1]!.attrs['clip-path']!.startsWith('url'));
  });

  test('what clip cannot take is told', () => {
    assert.match(draw('clip [circle 5x5 5]').error!, /clip takes two corners of a box/);
    assert.match(draw('clip 0x0').error!, /clip is written clip top-left bottom-right/);
    // one corner, then a block: a corner is missing, not a shape to clip to
    const one = draw('clip 10x10 [box 0x0 5x5]').error!;
    assert.match(one, /clip is written clip top-left bottom-right/);
    assert.doesNotMatch(one, /no shapes to clip to/);
  });

  test('a moving clip tweens: the box between where it was and where it goes', () => {
    const t = tweenTo(b('pen off fill-pen black clip 0x0 10x10 box 0x0 40x40'), drawSvg(b('pen off fill-pen black clip 0x0 10x10 box 0x0 40x40')).kids, b('pen off fill-pen black clip 10x0 20x10 box 0x0 40x40'), { x: 1, y: 1 }, 'tb-draw');
    assert.ok(t !== null);
    region(tweenAt(t, 0.5).els, inBox([5, 0], [15, 10]), { to: [40, 40] });
  });

  test('a clip put down far from where the shape is drawn keeps its box to the unit', () => {
    region('pen off fill-pen black clip 0x0 50x100 exclude translate 1000000000x0 box -1000000000x0 -999999900x100',
      p => !inBox([0, 0], [50, 100])(p));
  });
});
