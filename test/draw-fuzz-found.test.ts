// Cases the draw fuzz (test/draw-fuzz.test.ts) found, each kept as a plain test of what it should draw.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';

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
    assert.equal(shape('arc 0x0 10x10 1e18 90').attrs['d'], shape(`arc 0x0 10x10 ${1e18 % 360} 90`).attrs['d']);
    assert.equal(shape('arc 0x0 10x10 -1e25 10').attrs['d'], shape(`arc 0x0 10x10 ${-1e25 % 360} 10`).attrs['d']);
    assert.equal(shape('arc 0x0 10x10 1e30 0').attrs['d'], shape(`arc 0x0 10x10 ${1e30 % 360} 0`).attrs['d']);
  });

  test('a sweep of many turns is a whole turn, and a gradient pen spans the whole ellipse', () => {
    assert.equal(shape('arc 0x0 10x10 0 1e15').attrs['d'], shape('arc 0x0 10x10 0 360').attrs['d']);
    assert.deepEqual(drawSvg(b('pen linear red blue arc 0x0 10x10 0 -1e15')), drawSvg(b('pen linear red blue arc 0x0 10x10 0 -360')));
  });
});
