// A drawing moving to one of the same shape (src/host/draw-tween.ts): which drawings are alike, the
// picture part of the way, and blended colors. The browser test draws it frame by frame.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg } from '../src/host/draw.ts';
import { alike, between, tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const pic = (src: string) => drawSvg(b(src)).kids;

describe('draw tween', () => {
  test('drawings are alike when only their numbers, words and texts differ', () => {
    assert.ok(alike(b('pen red circle 10x10 5'), b('pen blue circle 30x20 9.5')));
    assert.ok(alike(b('push [text 0x0 "a"]'), b('push [text 4x4 "bb"]')));
    assert.ok(!alike(b('circle 10x10 5'), b('circle 10x10 5 6')));
    assert.ok(!alike(b('circle 10x10 5'), b('circle 10x10 "5"')));
    assert.ok(!alike(b('push [box 0x0 1x1]'), b('push [box 0x0]')));
  });

  test('part of the way, numbers, pairs and percents are between; the rest is the new one', () => {
    const half = between(b('pen red 20% circle 0x10 4 text 0x0 "a"'), b('pen blue 60% circle 10x30 8 text 0x0 "b"'), 0.5);
    assert.deepEqual(drawSvg(half).kids, pic('pen blue 40% circle 5x20 6 text 0x0 "b"'));
  });

  test('a move to a drawing of another shape is none', () => {
    const was = b('circle 10x10 5');
    assert.equal(tweenTo(was, drawSvg(was).kids, b('box 0x0 4x4'), { x: 1, y: 1 }), null);
    // alike blocks whose pictures differ: bold text has a weight, italic a style
    const bold = b('font [bold] text 0x0 "a"');
    assert.equal(tweenTo(bold, drawSvg(bold).kids, b('font [italic] text 0x0 "a"'), { x: 1, y: 1 }), null);
  });

  test('a color that changed is the old and the new blended; from none it fades in', () => {
    const was = b('fill-pen red circle 10x10 5');
    const t = tweenTo(was, drawSvg(was).kids, b('fill-pen blue circle 10x10 5'), { x: 1, y: 1 })!;
    assert.equal(tweenAt(t, 0.25).els[0]!.attrs['fill'], 'color-mix(in oklch, var(--tb-c-blue) 25%, var(--tb-c-red))');
    assert.equal(tweenAt(t, 1).els[0]!.attrs['fill'], 'var(--tb-c-blue)');
    const off = b('fill-pen off circle 10x10 5');
    const u = tweenTo(off, drawSvg(off).kids, b('fill-pen blue circle 10x10 5'), { x: 1, y: 1 })!;
    assert.equal(tweenAt(u, 0.25).els[0]!.attrs['fill'], 'color-mix(in oklch, var(--tb-c-blue) 25%, transparent)');
    assert.equal(tweenAt(u, 1).els[0]!.attrs['fill'], 'var(--tb-c-blue)');
  });

  test('an arc keeps its turn part of the way: the angles move, not the ends', () => {
    const was = b('arc 50x50 40x40 0 90');
    const t = tweenTo(was, drawSvg(was).kids, b('arc 50x50 40x40 0 170'), { x: 1, y: 1 })!;
    assert.deepEqual(tweenAt(t, 0.5).els, pic('arc 50x50 40x40 0 130'));
  });

  test('a stretched drawing moves in the spread it was given', () => {
    const was = b('circle 10x10 5');
    const t = tweenTo(was, drawSvg(was, { x: 2, y: 1 }).kids, b('circle 20x10 5'), { x: 2, y: 1 })!;
    assert.equal(tweenAt(t, 0.5).els[0]!.attrs['cx'], '30');
  });
});
