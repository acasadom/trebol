// Shadows in a drawing that moves, tested from what the documentation promises (docs/ui/10-charts.md
// "Light and shadow": "A shadow that changes in a drawing that moves runs from its old offset, blur and color
// to the new ones", and "A drawing you set": the same commands with other numbers or colors move).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { drawSvg } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import { all, block, castOf, casts, filters, near, ok, one, plainColor, ref, shapes, type El } from './draw-shadow-helpers.ts';
import '../src/host/paint-builtin.ts';

describe('shadow: a drawing that moves (10-charts.md "A shadow that changes ... runs from its old offset, blur and color")', () => {
  /** The frame at a part of the way between two drawings on one canvas, or null if drawn at once. */
  function frame(from: string, to: string, part: number) {
    const a = block(from), b = block(to);
    const ea = drawSvg(a, { x: 1, y: 1 }, 'cv').kids;
    const t = tweenTo(a, ea, b, { x: 1, y: 1 }, 'cv');
    return t ? tweenAt(t, part) : null;
  }
  function valid(els: El[], what: string) {
    for (const s of shapes(els)) {
      const id = ref(s.attrs.filter);
      if (id) assert.ok(filters(els).some(f => f.attrs.id === id), `${what}: ${s.tag} uses filter #${id}, which is defined`);
    }
    const ids = all(els).map(e => e.attrs.id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length, `${what}: ids unique`);
  }
  const shadowAt = (els: El[]) => casts(castOf(els, shapes(els)[0]!))[0]!;

  test('a shadow that changes runs from its old offset, blur and spread to the new ones', () => {
    const from = 'shadow 0x0 0 0 black 30% box 0x0 10x10', to = 'shadow 0x10 8 4 navy 100% box 0x0 10x10';
    const f = frame(from, to, 0.5);
    assert.ok(f, 'the same shape with other numbers and colors moves');
    valid(f.els, 'halfway');
    const c = shadowAt(f.els);
    near(c.dy, 5, 'dy halfway', 0.01);
    const b1 = one(to).blur;
    assert.ok(c.blur > 0 && c.blur < b1, `blur halfway ${c.blur} is between 0 and ${b1}`);
    assert.ok(c.spread > 0 && c.spread < 4, `spread halfway ${c.spread}`);
  });

  test('halfway from black 30% to navy 100%: the color is a blend of black and navy, how much shows is between, never through gray', () => {
    const f = frame('shadow 0x4 0 0 black 30% box 0x0 10x10', 'shadow 0x4 0 0 navy 100% box 0x0 10x10', 0.5)!;
    assert.ok(f);
    const c = shadowAt(f.els);
    assert.ok(!/transparent/.test(c.color), `the color part is not mixed with transparent: ${c.color}`);
    assert.ok(c.color.includes(plainColor('navy')) && c.color.includes(plainColor('black')), `a blend of navy and black: ${c.color}`);
    assert.ok(c.alpha > 0.3 && c.alpha < 1, `how much shows is between 30% and 100%: ${c.alpha}`);
    near(c.alpha, 0.65, 'halfway', 0.02);
  });

  test('a shadow fading in from off keeps the new color and fades by how much shows (10-charts.md: a color that was off fades)', () => {
    const f = frame('shadow 0x4 0 0 off box 0x0 10x10', 'shadow 0x4 0 0 red box 0x0 10x10', 0.5);
    assert.ok(f, 'off to a color is the same shape');
    valid(f.els, 'halfway');
    const c = shadowAt(f.els);
    assert.equal(c.color, plainColor('red'), `the color part is red, not a blend with black: ${c.color}`);
    assert.ok(c.alpha > 0 && c.alpha < 1, `how much shows is on its way: ${c.alpha}`);
  });

  test('a shadow fading out to off keeps its color and fades', () => {
    const f = frame('shadow 0x4 0 0 red box 0x0 10x10', 'shadow 0x4 0 0 off box 0x0 10x10', 0.5)!;
    assert.ok(f);
    const c = shadowAt(f.els);
    assert.equal(c.color, plainColor('red'), `the color part stays red: ${c.color}`);
    assert.ok(c.alpha > 0 && c.alpha < 1, `fading: ${c.alpha}`);
  });

  test('0% to 100% of other colors: the color blends, how much shows runs from 0 to 1', () => {
    const f = frame('shadow 0x4 0 0 red 0% box 0x0 10x10', 'shadow 0x4 0 0 blue 100% box 0x0 10x10', 0.25)!;
    const c = shadowAt(f.els);
    assert.ok(!/transparent/.test(c.color), c.color);
    near(c.alpha, 0.25, 'a quarter of the way', 0.02);
  });

  test('the ends of a move are the two drawings', () => {
    const from = 'shadow 2x4 3 1 black 30% box 0x0 10x10', to = 'shadow 6x8 9 3 navy 90% box 0x0 10x10';
    const at0 = shadowAt(frame(from, to, 0)!.els), at1 = shadowAt(frame(from, to, 1)!.els);
    const a = one(from), b = one(to);
    for (const k of ['dx', 'dy', 'blur', 'spread', 'alpha'] as const) {
      near(at0[k], a[k], `start ${k}`, 0.01); near(at1[k], b[k], `end ${k}`, 0.01);
    }
  });

  test('every frame of a move uses filters it defines', () => {
    const from = 'shadow 0x4 box 0x0 1x1 shadow 2x2 inset circle 5x5 3', to = 'shadow 0x9 box 0x0 1x1 shadow 1x1 inset circle 5x5 3';
    for (const p of [0, 0.1, 0.5, 0.9, 1]) {
      const f = frame(from, to, p);
      assert.ok(f, 'moves');
      valid(f.els, `at ${p}`);
    }
  });

  test('a change while it moves starts from where it is', () => {
    const a = 'shadow 0x0 0 0 black 30% box 0x0 10x10', b = 'shadow 0x10 0 0 navy 100% box 0x0 10x10', c = 'shadow 10x0 0 0 red 50% box 0x0 10x10';
    const mid = frame(a, b, 0.5)!;
    const t = tweenTo(mid.block, mid.els, block(c), { x: 1, y: 1 }, 'cv');
    assert.ok(t, 'moves on from the frame');
    const start = tweenAt(t, 0).els;
    valid(start, 'restart');
    near(shadowAt(start).dy, 5, 'starts where it was', 0.01);
    valid(tweenAt(t, 0.5).els, 'restart halfway');
  });

  test('a shadow added, removed, turned inset, or given a percent it had not: drawn at once, or every frame stays valid', () => {
    // these change the commands, not only their numbers or colors, so the docs allow drawing them at once
    const pairs = [
      ['box 0x0 10x10', 'shadow 0x4 box 0x0 10x10'],
      ['shadow 0x4 box 0x0 10x10', 'box 0x0 10x10'],
      ['shadow 0x4 box 0x0 10x10', 'shadow 0x4 inset box 0x0 10x10'],
      ['shadow 0x4 box 0x0 10x10', 'shadow 0x4 shadow 1x1 box 0x0 10x10'],
      ['shadow 0x4 black box 0x0 10x10', 'shadow 0x4 black 50% box 0x0 10x10'],
    ];
    for (const [from, to] of pairs) {
      ok(to!, undefined, 'cv');
      for (const p of [0, 0.5, 1]) {
        const f = frame(from!, to!, p);
        if (f) valid(f.els, `${from} -> ${to} at ${p}`);
      }
    }
  });

  /** Every shape's single shadow dy in a frame, in drawing order. */
  const dys = (els: El[]) => shapes(els).map(s => { const c = casts(castOf(els, s)); return c.length ? c[0]!.dy : null; });

  /** A pair of the same shape must move: a frame at every part, valid, each shape's dy on its way. */
  function moves(from: string, to: string) {
    const a = dys(ok(from, undefined, 'cv')), b = dys(ok(to, undefined, 'cv'));
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const f = frame(from, to, p);
      assert.ok(f, `${from} -> ${to} is the same shape with other numbers or colors, so it moves (frame at ${p})`);
      valid(f.els, `${from} -> ${to} at ${p}`);
      const d = dys(f.els);
      assert.equal(d.length, a.length, `at ${p}: as many shapes`);
      for (let i = 0; i < a.length; i++) {
        if (a[i] === null) { assert.equal(d[i], null, `at ${p}: shape ${i} has no shadow`); continue; }
        near(d[i]!, a[i]! + (b[i]! - a[i]!) * p, `at ${p}: shape ${i} dy runs from ${a[i]} to ${b[i]}`, 0.01);
      }
    }
  }

  test('only numbers or colors changing: the move happens (0x4 -> 0x8, black 30% -> black 50%)', () => {
    moves('shadow 0x4 box 0x0 10x10', 'shadow 0x8 box 0x0 10x10');
    moves('shadow 0x4 black 30% box 0x0 10x10', 'shadow 0x8 black 50% box 0x0 10x10');
    const f = frame('shadow 0x4 black 30% box 0x0 10x10', 'shadow 0x4 black 50% box 0x0 10x10', 0.5)!;
    near(shadowAt(f.els).alpha, 0.4, 'how much shows halfway', 0.02);
  });

  test('two shadows equal at first, one of them changing, still move', () => {
    moves('shadow 0x4 box 0x0 10x10 shadow off shadow 0x4 box 0x0 10x10',
      'shadow 0x4 box 0x0 10x10 shadow off shadow 0x8 box 0x0 10x10');
  });

  test('the same shadow in two pushes, one of them changing, still moves', () => {
    moves('push [shadow 0x4 box 0x0 10x10] push [shadow 0x4 box 0x0 10x10]',
      'push [shadow 0x4 box 0x0 10x10] push [shadow 0x8 box 0x0 10x10]');
  });

  test('two shadows that cross values mid-move: every frame keeps both, halfway too', () => {
    moves('shadow 0x4 box 0x0 10x10 shadow off shadow 0x8 box 0x0 10x10',
      'shadow 0x8 box 0x0 10x10 shadow off shadow 0x4 box 0x0 10x10');
    const f = frame('shadow 0x4 box 0x0 10x10 shadow off shadow 0x8 box 0x0 10x10',
      'shadow 0x8 box 0x0 10x10 shadow off shadow 0x4 box 0x0 10x10', 0.5)!;
    assert.deepEqual(dys(f.els).map(d => Math.round(d! * 100) / 100), [6, 6], 'both at 6 halfway, not the end');
  });

  test('the same shadow in two pushes, one translate changing, still moves', () => {
    moves('push [translate 0x0 shadow 0x4 box 0x0 10x10] push [translate 0x0 shadow 0x4 box 0x0 10x10]',
      'push [translate 0x0 shadow 0x4 box 0x0 10x10] push [translate 50x0 shadow 0x4 box 0x0 10x10]');
  });
});
