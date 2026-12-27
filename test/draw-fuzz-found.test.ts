// Cases the draw fuzz (test/draw-fuzz.test.ts) found, each kept as a plain test of what it should draw.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const shape = (src: string): El => {
  const { kids, error } = drawSvg(b(src));
  assert.equal(error, null, src);
  return kids.find(e => e.tag !== 'defs')!;
};

describe('a radius or a size below 0', () => {
  test('a circle with a radius below 0 has radius 0', () => {
    assert.equal(shape('circle 50x50 -10').attrs['r'], '0');
  });

  test('an ellipse from circle with radii below 0 has radii 0', () => {
    const e = shape('pen off circle 50x50 -10 -20');
    assert.equal(e.attrs['rx'], '0');
    assert.equal(e.attrs['ry'], '0');
  });

  test('an ellipse with a size below 0 has no width or height, and its pen still draws it as a line', () => {
    const e = shape('ellipse 10x10 -20x30');
    assert.equal(e.attrs['cx'], '10');
    assert.equal(e.attrs['rx'], '0.01');
    assert.equal(e.attrs['ry'], '15');
  });

  test('a box with a corner radius below 0 has square corners', () => {
    assert.equal(shape('box 0x0 10x10 -3').attrs['rx'], '0');
  });

  test('an arc with radii below 0 has radii 0', () => {
    assert.equal(shape('arc 50x50 -10x-20 0 90').attrs['d'], 'M50,50 A0,0 0 0 1 50,50');
  });

  test('text with a font size below 0 has size 0', () => {
    assert.equal(shape('font [size: -12] text 0x0 "a"').attrs['font-size'], '0');
  });

  test('a move from a radius above 0 to one below never draws one below 0 on the way', () => {
    const was = b('circle 0x0 10 box 0x0 9x9 4 font [size: 12] text 0x0 "a" arc 0x0 10x10 0 90');
    const next = b('circle 0x0 -10 box 0x0 9x9 -4 font [size: -12] text 0x0 "a" arc 0x0 -10x-10 0 90');
    const t = tweenTo(was, drawSvg(was).kids, next, { x: 1, y: 1 })!;
    assert.notEqual(t, null);
    const at = tweenAt(t, 0.75).els;
    assert.equal(at[0]!.attrs['r'], '0');
    assert.equal(at[1]!.attrs['rx'], '0');
    assert.equal(at[2]!.attrs['font-size'], '0');
  });
});

describe('an arc that starts or sweeps far past a turn', () => {
  test('starts where the same angle less whole turns starts, and draws as long', () => {
    assert.equal(shape('arc 0x0 10x10 1e15 90').attrs['d'], shape(`arc 0x0 10x10 ${1e15 % 360} 90`).attrs['d']);
    assert.equal(shape('arc 0x0 10x10 -123456789012.5 10').attrs['d'], shape(`arc 0x0 10x10 ${-123456789012.5 % 360} 10`).attrs['d']);
    // past 1e15 an angle counts as 1e15
    assert.equal(shape('arc 0x0 10x10 1e30 0').attrs['d'], shape(`arc 0x0 10x10 ${1e15 % 360} 0`).attrs['d']);
  });

  test('a sweep of many turns is a whole turn, and a gradient pen spans the whole ellipse', () => {
    assert.equal(shape('arc 0x0 10x10 0 1e15').attrs['d'], shape('arc 0x0 10x10 0 360').attrs['d']);
    assert.deepEqual(drawSvg(b('pen linear red blue arc 0x0 10x10 0 -1e15')), drawSvg(b('pen linear red blue arc 0x0 10x10 0 -360')));
  });
});

describe('a number past 1e15 either way', () => {
  const finite = (src: string): void => {
    const { kids, error } = drawSvg(b(src));
    assert.equal(error, null, src);
    assert.doesNotMatch(JSON.stringify(kids), /Infinity|NaN/, src);
  };

  test('counts as 1e15, in every command that takes a number or a point', () => {
    for (const src of ['circle 0x0 1e308', 'circle 0x0 1e309', 'box 0x0 10x10 1e308', 'line-width 1e308 line 0x0 1x1',
      'font [size: 1e308] text 0x0 "a"', 'rotate 1e308 circle 0x0 1', 'circle 1e308x0 5', 'box -1e308x0 1e308x1',
      'shadow 1e308x0 circle 0x0 5', 'shadow 1x1 1e308 1e308 circle 0x0 5', 'pen linear red blue line 0x0 1e308x0',
      'pen radial red blue 0x0 1e308 circle 0x0 5', 'scale 1e308 circle 0x0 1', 'translate -1e309x0 circle 0x0 1',
      'arc 0x0 1e308x1e308 1e309 1e309', 'clip 0x0 1e308x1e308 circle 0x0 5', 'image %a.png 0x0 1e308x1e308',
      'image %a.png crop 1e308x0 1e308x1e308', 'ellipse 0x0 1e308x1e308', 'curve 0x0 1e308x0 1x1']) finite(src);
  });

  test('draws as 1e15 does', () => {
    assert.deepEqual(drawSvg(b('circle 1e308x-1e309 1e308')), drawSvg(b('circle 1e15x-1e15 1e15')));
  });
});

describe('a move to or from a number past 1e15', () => {
  test('moves as to or from 1e15', () => {
    const was = b('circle 0x0 2 box 0x0 1x1');
    const t = tweenTo(was, drawSvg(was).kids, b('circle 1e19x0 1e300 box 0x0 -1e309x1'), { x: 1, y: 1 })!;
    const same = tweenTo(was, drawSvg(was).kids, b('circle 1e15x0 1e15 box 0x0 -1e15x1'), { x: 1, y: 1 })!;
    for (const part of [1e-9, 0.25, 0.5]) assert.deepEqual(tweenAt(t, part).els, tweenAt(same, part).els);
  });
});
