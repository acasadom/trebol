// Clips in the draw dialect, tested from what the documentation promises (docs/ui/10-charts.md "Only part of
// it", docs/_reference/21-draw.md and docs/reference/draw.md "clip"), on the SVG elements drawSvg returns,
// read as a renderer reads them (draw-clip-helpers.ts): what shows at each point, not how the markup is spelled.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { drawSvg } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import { times, inverse, rotated, scaled, translated, type Matrix } from '../src/host/draw-matrix.ts';
import { all, anyAt, apply, block, clipsLet, covers, draw, inBox, ok, path, ref, region, seenAt, shapes, showsAt, valid, type El, type Pt } from './draw-clip-helpers.ts';
import '../src/host/paint-builtin.ts';

const FULL = 'pen off fill-pen black';
const BIG = 'box -10x-10 110x110';
const every = () => true;
const not = (f: (p: Pt) => boolean) => (p: Pt) => !f(p);
const and = (f: (p: Pt) => boolean, g: (p: Pt) => boolean) => (p: Pt) => f(p) && g(p);
const or = (f: (p: Pt) => boolean, g: (p: Pt) => boolean) => (p: Pt) => f(p) || g(p);
const xor = (f: (p: Pt) => boolean, g: (p: Pt) => boolean) => (p: Pt) => f(p) !== g(p);
const A = inBox([10, 10], [60, 60]), B = inBox([40, 40], [90, 90]);
const AB = `clip 10x10 60x60 clip 40x40 90x90`;

describe('clip: each way a box joins the clip in force (21-draw.md clip)', () => {
  test('a clip with no word shows what follows only inside its box (replace is the default)', () => {
    region(`${FULL} clip 10x10 50x50 ${BIG}`, inBox([10, 10], [50, 50]));
    const k = ok(`${FULL} clip 10x10 50x50 ${BIG}`);
    assert.ok(seenAt(k, [11, 11]).length === 1 && seenAt(k, [49, 49]).length === 1, 'just inside the corners shows');
    assert.ok(seenAt(k, [51, 30]).length === 0 && seenAt(k, [30, 9]).length === 0, 'just outside does not');
  });
  test('replace starts over: the box alone, whatever was in force', () => {
    region(`${FULL} ${AB} replace ${BIG}`, B);
    region(`${FULL} clip 0x0 30x30 clip 50x50 90x90 ${BIG}`, inBox([50, 50], [90, 90]));
  });
  test('intersect keeps what both share', () => region(`${FULL} ${AB} intersect ${BIG}`, and(A, B)));
  test('union takes both together', () => region(`${FULL} ${AB} union ${BIG}`, or(A, B)));
  test('xor shows what only one of them covers', () => region(`${FULL} ${AB} xor ${BIG}`, xor(A, B)));
  test('exclude is the clip in force without the box', () => {
    region(`${FULL} ${AB} exclude ${BIG}`, and(A, not(B)));
    region(`${FULL} clip 0x0 100x100 clip 30x30 70x70 exclude ${BIG}`, and(inBox([0, 0], [100, 100]), not(inBox([30, 30], [70, 70]))));
  });
  test('the 10-charts.md window: the frame is a box with the window taken out of it', () => {
    const k = ok(`pen off fill-pen raised clip 20x20 280x100 exclude [box 0x0 300x120]`);
    const s = shapes(k)[0]!;
    assert.ok(showsAt(k, s, [10, 10]) && showsAt(k, s, [290, 110]), 'the frame shows around the window');
    assert.ok(!showsAt(k, s, [150, 60]), 'the window is taken out');
  });
  // docs silent: with no clip in force, "the clip in force" is the whole drawing (nothing hidden yet), so
  // intersect gives the box, union everything, xor and exclude everything but the box.
  test('with no clip in force, each mode joins the box to the whole drawing', () => {
    const C = inBox([30, 30], [70, 70]);
    region(`${FULL} clip 30x30 70x70 intersect ${BIG}`, C);
    region(`${FULL} clip 30x30 70x70 union ${BIG}`, every);
    region(`${FULL} clip 30x30 70x70 xor ${BIG}`, not(C));
    region(`${FULL} clip 30x30 70x70 exclude ${BIG}`, not(C));
  });

  // a model of the docs: each mode as a set operation on the clip in force, null meaning nothing clipped
  type Clip = { a: Pt; b: Pt; mode: string };
  function expected(clips: Clip[]): (p: Pt) => boolean {
    let f: ((p: Pt) => boolean) | null = null;
    for (const c of clips) {
      const box = inBox(c.a, c.b), was: (p: Pt) => boolean = f ?? every;
      f = c.mode === 'intersect' ? and(was, box) : c.mode === 'union' ? or(was, box) : c.mode === 'xor' ? xor(was, box)
        : c.mode === 'exclude' ? and(was, not(box)) : box;
    }
    return f ?? every;
  }
  test('random chains of clips, every mode, corners in any order, show what the modes say, one after another', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const modes = ['', 'replace', 'intersect', 'union', 'xor', 'exclude'];
    for (let run = 0; run < 120; run++) {
      const clips: Clip[] = Array.from({ length: 1 + rnd(5) }, () => ({
        a: [rnd(140) - 20, rnd(140) - 20] as Pt, b: [rnd(140) - 20, rnd(140) - 20] as Pt, mode: modes[rnd(6)]!,
      }));
      const src = clips.map(c => `clip ${c.a[0]}x${c.a[1]} ${c.b[0]}x${c.b[1]} ${c.mode}`).join(' ');
      region(`${FULL} ${src} ${BIG}`, expected(clips), { step: 7 });
    }
  });
});

describe('clip: the box itself', () => {
  // docs silent: the two corners are named top-left and bottom-right; corners given the other way round are
  // read as the same box (the box between them), not as an empty or an error.
  test('corners given bottom-right first, or the other diagonal, make the same box', () => {
    for (const c of ['50x50 10x10', '50x10 10x50', '10x50 50x10']) region(`${FULL} clip ${c} ${BIG}`, inBox([10, 10], [50, 50]));
  });
  test('a box of no size shows nothing with replace, and changes nothing joined by union, xor or exclude', () => {
    for (const z of ['10x10 10x50', '10x10 50x10', '30x30 30x30']) {
      const k = ok(`${FULL} clip ${z} ${BIG}`);
      assert.equal(seenAt(k, [30, 30]).length + seenAt(k, [12, 12]).length, 0, `clip ${z}: nothing shows`);
      region(`${FULL} clip 10x10 60x60 clip ${z} union ${BIG}`, A);
      region(`${FULL} clip 10x10 60x60 clip ${z} xor ${BIG}`, A);
      region(`${FULL} clip 10x10 60x60 clip ${z} exclude ${BIG}`, A);
      region(`${FULL} clip 10x10 60x60 clip ${z} intersect ${BIG}`, () => false);
    }
  });
  test('negative corners', () => region(`${FULL} clip -50x-50 20x30 ${BIG}`, inBox([-50, -50], [20, 30]), { from: [-10, -10], to: [110, 110] }));
  test('huge corners, with every mode', () => {
    const H = '-90000000x-90000000 90000000x90000000';
    region(`${FULL} clip 10x10 60x60 clip ${H} union ${BIG}`, every);
    region(`${FULL} clip 10x10 60x60 clip ${H} intersect ${BIG}`, A);
    region(`${FULL} clip 10x10 60x60 clip ${H} xor ${BIG}`, not(A));
    region(`${FULL} clip ${H} exclude ${BIG}`, () => false);
    region(`${FULL} clip 50x50 99999999x99999999 ${BIG}`, inBox([50, 50], [1e9, 1e9]));
  });
  test('huge corners scaled down onto the canvas still join right', () => {
    // scale 0.0001: the box 0..500000 sits at 0..50 on the canvas, 0..3000000 at 0..300
    const s = 'scale 0.0001';
    region(`${FULL} ${s} clip 0x0 500000x500000 exclude scale 10000 ${BIG}`, not(inBox([0, 0], [50, 50])));
    region(`${FULL} ${s} clip 0x0 500000x500000 clip 0x0 3000000x3000000 xor scale 10000 ${BIG}`, not(inBox([0, 0], [50, 50])));
  });
  test('far from the origin: a clip put down under a big translate joins right with exclude, xor and union', () => {
    // translate -3000000x0: the box 3000000..3000050 sits at 0..50 on the canvas
    const t = 'translate -3000000x0', back = 'translate 3000000x0';
    region(`${FULL} ${t} clip 3000000x0 3000050x100 exclude ${back} ${BIG}`, not(inBox([0, 0], [50, 100])));
    region(`${FULL} ${t} clip 3000000x0 3000050x100 xor ${back} ${BIG}`, not(inBox([0, 0], [50, 100])));
    region(`${FULL} clip 0x0 30x100 ${t} clip 3000060x0 3000090x100 union ${back} ${BIG}`, or(inBox([0, 0], [30, 100]), inBox([60, 0], [90, 100])));
  });
  test('a box outside the canvas hides all that follows, without an error', () => {
    region(`${FULL} clip 200x200 300x300 ${BIG}`, () => false);
    region(`${FULL} clip -300x-300 -200x-200 ${BIG}`, () => false);
  });
});

describe('clip: with a block, without one, and push', () => {
  test('with a block, only the block is clipped', () => {
    const k = ok(`${FULL} clip 10x10 50x50 [${BIG}] ${BIG}`);
    const [a, b] = shapes(k);
    region(k, inBox([10, 10], [50, 50]), { shape: 0 });
    region(k, every, { shape: 1 });
    assert.ok(a && b);
  });
  test('without a block, the rest of the drawing is clipped, inside pushes and after them too', () => {
    const k = ok(`${FULL} clip 10x10 50x50 ${BIG} push [${BIG}] ${BIG}`);
    for (const i of [0, 1, 2]) region(k, inBox([10, 10], [50, 50]), { shape: i });
  });
  test('shapes drawn before the clip are not clipped', () => {
    const k = ok(`${FULL} ${BIG} clip 10x10 50x50 ${BIG}`);
    region(k, every, { shape: 0 });
    region(k, inBox([10, 10], [50, 50]), { shape: 1 });
  });
  test('after a block clip, the clip in force before it holds again', () => {
    const k = ok(`${FULL} clip 0x0 50x100 clip 50x0 100x100 [${BIG}] ${BIG}`);
    region(k, inBox([50, 0], [100, 100]), { shape: 0 });
    region(k, inBox([0, 0], [50, 100]), { shape: 1 });
  });
  test('a block clip with a mode joins the clip in force for the block only', () => {
    for (const [mode, f] of [['intersect', and(A, B)], ['union', or(A, B)], ['xor', xor(A, B)], ['exclude', and(A, not(B))], ['replace', B]] as const) {
      const k = ok(`${FULL} ${AB} ${mode} [${BIG}] ${BIG}`);
      region(k, f, { shape: 0 });
      region(k, A, { shape: 1 });
    }
  });
  test('a clip inside a block clip joins it, and both end with their blocks', () => {
    const k = ok(`${FULL} clip 10x10 60x60 [clip 40x40 90x90 intersect [${BIG}] ${BIG}] ${BIG}`);
    region(k, and(A, B), { shape: 0 });
    region(k, A, { shape: 1 });
    region(k, every, { shape: 2 });
  });
  // docs silent: a clip with no block inside a block clip clips the rest of that block; "only that block is
  // clipped" is read as: what the block does to the clip ends with it, as with push.
  test('a clip without a block inside a block clip ends with the block', () => {
    const k = ok(`${FULL} clip 10x10 60x60 [clip 40x40 90x90 union ${BIG}] ${BIG}`);
    region(k, or(A, B), { shape: 0 });
    region(k, every, { shape: 1 });
  });
  test('a push keeps its own clip: it ends with the push', () => {
    const k = ok(`${FULL} push [clip 10x10 50x50 ${BIG}] ${BIG}`);
    region(k, inBox([10, 10], [50, 50]), { shape: 0 });
    region(k, every, { shape: 1 });
  });
  test('the clip in force before a push holds inside it, a clip joined inside ends with it', () => {
    const k = ok(`${FULL} clip 10x10 60x60 push [${BIG} clip 40x40 90x90 union ${BIG}] ${BIG}`);
    region(k, A, { shape: 0 });
    region(k, or(A, B), { shape: 1 });
    region(k, A, { shape: 2 });
  });
  test('nested pushes each keep their own', () => {
    const k = ok(`${FULL} push [clip 10x10 60x60 push [clip 40x40 90x90 intersect ${BIG}] ${BIG}] ${BIG}`);
    region(k, and(A, B), { shape: 0 });
    region(k, A, { shape: 1 });
    region(k, every, { shape: 2 });
  });
});

describe('clip: transforms and stretching', () => {
  const box = inBox([0, 0], [50, 50]);
  test('the box stays where it was put when translate, rotate or scale comes after it', () => {
    region(`${FULL} clip 0x0 50x50 translate 25x25 ${BIG}`, box, { from: [-20, -20], to: [140, 140] });
    region(`${FULL} clip 0x0 50x50 rotate 45 50x50 ${BIG}`, box, { from: [-30, -30], to: [130, 130] });
    region(`${FULL} clip 0x0 50x50 scale 2 ${BIG}`, box, { from: [-20, -20], to: [220, 220] });
    region(`${FULL} clip 0x0 50x50 translate 10x0 rotate 30 scale 0.5 2 ${BIG}`, box, { from: [-60, -60], to: [160, 260] });
  });
  test('the 10-charts.md moved box: a clip on the left half, the box moved to the right, nothing shows', () => {
    region(`${FULL} clip 0x0 50x100 translate 50x0 box 0x0 50x100`, () => false, { to: [100, 100] });
  });
  /** The box 0..50 x 0..20 put down under a transform, as a set of drawing points. */
  const under = (m: Matrix) => (p: Pt) => inBox([0, 0], [50, 20])(apply(inverse(m), p));
  const wide = { from: [-120, -120] as Pt, to: [220, 220] as Pt, step: 6 };
  for (const [cmd, m] of [
    ['translate 50x30', translated(50, 30)],
    ['rotate 90 50x50', rotated(90, [50, 50])],
    ['rotate 30', rotated(30, null)],
    ['scale 2', scaled(2, 2)],
    ['scale 3 0.5', scaled(3, 0.5)],
    ['translate 10x10 rotate 30 scale 2', times(times(translated(10, 10), rotated(30, null)), scaled(2, 2))],
  ] as const) {
    test(`after ${cmd}, the box is in the transformed space`, () => {
      region(`${FULL} ${cmd} clip 0x0 50x20 box -500x-500 500x500`, under(m as Matrix), wide);
    });
  }
  test('a transform after the clip inside a push, and a clip after a transform inside a push, end with it', () => {
    const k = ok(`${FULL} push [translate 50x0 clip 0x0 25x100 box -100x-100 100x200] ${BIG}`);
    region(k, inBox([50, 0], [75, 100]), { shape: 0, from: [-10, -10], to: [150, 110] });
    region(k, every, { shape: 1 });
  });
  test('scale 0 squashes the clip box or the shapes to nothing, without an error', () => {
    assert.equal(anyAt(`${FULL} scale 0 clip 0x0 50x50 ${BIG}`, [0, 0]) || anyAt(`${FULL} scale 0 clip 0x0 50x50 ${BIG}`, [25, 25]), false);
    for (const src of [`clip 0x0 50x50 scale 0 ${BIG}`, `scale 0 0 clip 0x0 50x50 exclude [${BIG}]`, `scale 0 1 clip 10x10 50x50 xor ${BIG}`]) ok(`${FULL} ${src}`);
    // a clip squashed by scale 0 inside a push ends with it: what follows shows again
    region(`${FULL} push [scale 0 clip 0x0 50x50] ${BIG}`, every);
  });
  test('tiny scales: a box put down far away under scale 0.001 sits where the scale puts it', () => {
    region(`${FULL} scale 0.001 clip 10000x10000 50000x50000 scale 1000 ${BIG}`, inBox([10, 10], [50, 50]));
    region(`${FULL} scale 0.000001 clip 10000000x0 50000000x100000000 scale 1000000 ${BIG}`, inBox([10, 0], [50, 100]));
  });
  test('nested transforms in pushes, with clips at each level', () => {
    const m = times(translated(20, 0), rotated(10, [50, 50]));
    const k = ok(`${FULL} translate 20x0 push [rotate 10 50x50 clip 0x0 50x20 push [scale 2 clip 0x0 30x30 intersect box -100x-100 100x100]]`);
    region(k, and(under(m), (p: Pt) => inBox([0, 0], [30, 30])(apply(inverse(times(m, scaled(2, 2))), p))), wide);
  });
  // docs silent: "its points spread across that width" (10-charts.md), and the corners are points, so they spread.
  test('a canvas drawn wider or narrower than its size spreads the clip box as it spreads the shapes', () => {
    region(`${FULL} clip 10x0 50x100 box 0x0 100x100`, inBox([30, 0], [150, 100]), { spread: { x: 3, y: 1 }, to: [300, 100] });
    region(`${FULL} clip 10x0 50x100 box 0x0 100x100`, inBox([5, 0], [25, 100]), { spread: { x: 0.5, y: 1 }, to: [50, 100], step: 2 });
  });
});

describe('clip: what is clipped', () => {
  test('lines are clipped', () => {
    const k = ok(`pen black line-width 6 clip 0x0 50x100 line 0x50 100x50`);
    const s = shapes(k)[0]!;
    assert.ok(showsAt(k, s, [25, 50]), 'the line shows inside');
    assert.ok(covers(k, s, [75, 50]) && !showsAt(k, s, [75, 50]), 'and not outside');
  });
  test('text is clipped', () => {
    const k = ok(`pen black clip 0x0 50x100 text 10x10 "in" text 60x10 "out"`);
    const [a, b] = shapes(k);
    assert.ok(clipsLet(k, a!, [12, 12]), 'text inside the box shows');
    assert.ok(!clipsLet(k, b!, [62, 12]), 'text outside it does not');
  });
  test('every kind of shape after it is clipped', () => {
    for (const s of ['box 0x0 100x100', 'circle 50x50 50', 'ellipse 0x0 100x100', 'triangle 0x0 100x0 50x100', 'polygon 0x0 100x0 100x100 0x100']) {
      const k = ok(`${FULL} clip 0x0 50x100 ${s}`);
      const sh = shapes(k)[0]!;
      assert.ok(showsAt(k, sh, [45, 20]) || showsAt(k, sh, [40, 45]), `${s}: shows inside`);
      for (const x of [55, 70, 90]) for (const y of [10, 30, 50, 70, 90]) assert.ok(!showsAt(k, sh, [x, y]), `${s}: hidden at ${x}x${y}`);
    }
  });
  test('a shape with a shadow and a gradient is clipped, its shadow with it, and the gradient still runs across the whole shape', () => {
    const src = 'pen off shadow 20x20 0 0 black 100% fill-pen linear red blue';
    const k = ok(`${src} clip 0x0 50x100 box 10x10 40x40`);
    const s = shapes(k)[0]!;
    assert.ok(showsAt(k, s, [25, 25]), 'the shape shows');
    // SVG clips an element after its filter, so the shadow is clipped only when the clip is on the filtered element or around it
    const chain = [...(path(k, s) ?? []), s];
    const f = chain.findIndex(e => ref(e.attrs.filter));
    assert.ok(f >= 0, 'the shape casts its shadow');
    const lets = (p: Pt) => clipsLet(k, chain[f]!, p);
    assert.ok(!lets([55, 55]), 'the shadow at 50..60 (outside the box) is clipped by a clip on the filtered element or around it');
    // the gradient: the same as without the clip
    const g = (els: El[]) => all(els).filter(e => e.tag === 'linearGradient').map(e => ({ ...e, attrs: { ...e.attrs, id: '' } }));
    assert.deepEqual(g(k), g(ok(`${src} box 10x10 40x40`)), 'the gradient runs across the shape as it does with no clip');
  });
});

describe('clip: errors (21-draw.md clip)', () => {
  test('a block right after clip says there is no shape sub-dialect', () => {
    for (const src of ['clip [box 0x0 1x1]', 'clip [] box 0x0 1x1']) {
      const r = draw(src);
      assert.ok(r.error, `${src} is an error`);
      assert.match(r.error!, /clip/, `${src}: names clip: ${r.error}`);
      assert.match(r.error!, /shape/i, `${src}: says it is about clipping to a shape: ${r.error}`);
    }
  });
  test('missing corners, or values that are no pairs, are errors that name clip', () => {
    for (const src of ['clip', 'clip 10x10', 'clip 10x10 box 0x0 1x1', 'clip 10 20 box 0x0 1x1', 'clip 10x10 20 box 0x0 1x1',
      'clip "a" 10x10 box 0x0 1x1', 'clip 10x10 red box 0x0 1x1', 'clip intersect 10x10 20x20', 'clip 10x10 [box 0x0 1x1]']) {
      const r = draw(src);
      assert.ok(r.error, `${src} is an error`);
      assert.match(r.error!, /clip/, `${src}: ${r.error}`);
    }
  });
  // docs silent: the word after the corners is optional; a word that is no mode is read as the next command,
  // as the shadow docs say of a word that ends a shadow.
  test('a word after the corners that is no mode is read as the next command', () => {
    const k = ok('pen red fill-pen off clip 10x10 50x50 pen blue box 0x0 100x100');
    const s = shapes(k)[0]!;
    assert.equal(s.attrs.stroke, shapes(ok('pen blue box 0x0 1x1'))[0]!.attrs.stroke, 'pen blue was read');
    assert.ok(clipsLet(k, s, [30, 30]) && !clipsLet(k, s, [70, 70]), 'and the clip holds, as replace');
    const r = draw('clip 10x10 50x50 blorange box 0x0 1x1');
    assert.ok(r.error && r.error.includes('blorange'), `an unknown word names itself: ${r.error}`);
  });
});

describe('clip: a drawing that changes (10-charts.md "slides from its old box to the new one")', () => {
  function frame(from: string, to: string, part: number) {
    const a = block(from), b = block(to);
    const t = tweenTo(a, drawSvg(a, { x: 1, y: 1 }, 'cv').kids, b, { x: 1, y: 1 }, 'cv');
    if (!t) return null;
    const f = tweenAt(t, part);
    valid(f.els, `${part} of the way`);
    return f;
  }
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  test('a clip box slides from the old box to the new one, every frame, ending at each drawing', () => {
    const from = `${FULL} clip 0x0 20x20 ${BIG}`, to = `${FULL} clip 60x60 100x100 ${BIG}`;
    for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const f = frame(from, to, t);
      assert.ok(f, `${t}: the same drawing with other numbers moves`);
      region(f.els, inBox([lerp(0, 60, t), lerp(0, 60, t)], [lerp(20, 100, t), lerp(20, 100, t)]), { step: 3 });
    }
  });
  test('a box that grows from nothing slides open', () => {
    const f = frame(`${FULL} clip 50x50 50x50 ${BIG}`, `${FULL} clip 10x10 90x90 ${BIG}`, 0.5);
    assert.ok(f);
    region(f.els, inBox([30, 30], [70, 70]));
  });
  for (const mode of ['union', 'xor', 'intersect', 'exclude']) {
    test(`two ${mode} clips that part, meet, overlap and become equal still move every frame`, () => {
      const op = { union: or, xor, intersect: and, exclude: (f: (p: Pt) => boolean, g: (p: Pt) => boolean) => and(f, not(g)) }[mode]!;
      const steps = [[0, 30, 70, 100], [0, 50, 50, 100], [0, 70, 30, 100], [20, 80, 20, 80], [0, 30, 70, 100]];
      for (let i = 0; i + 1 < steps.length; i++) {
        const [a, b] = [steps[i]!, steps[i + 1]!];
        const src = (s: number[]) => `${FULL} clip ${s[0]}x0 ${s[1]}x100 clip ${s[2]}x0 ${s[3]}x100 ${mode} ${BIG}`;
        for (const t of [0.2, 0.5, 0.8]) {
          const f = frame(src(a), src(b), t);
          assert.ok(f, `${src(a)} to ${src(b)}: moves (${t})`);
          const s = a.map((v, j) => lerp(v, b[j]!, t));
          region(f.els, op(inBox([s[0]!, -1e9], [s[1]!, 1e9]), inBox([s[2]!, -1e9], [s[3]!, 1e9])), { step: 3 });
        }
      }
    });
  }
  test('a change while it moves starts from where it is', () => {
    const mid = frame(`${FULL} clip 0x0 20x100 ${BIG}`, `${FULL} clip 0x0 80x100 ${BIG}`, 0.5)!;
    const next = block(`${FULL} clip 0x0 20x100 ${BIG}`);
    const t = tweenTo(mid.block, mid.els, next, { x: 1, y: 1 }, 'cv');
    assert.ok(t, 'moves on from the frame on show');
    region(tweenAt(t, 0).els, inBox([0, 0], [50, 100]));
    region(tweenAt(t, 0.5).els, inBox([0, 0], [35, 100]));
  });
  // docs: "A drawing of another shape is drawn at once"; a clip that appears or goes, or a mode word that
  // changes, is not "the same commands with other numbers, colors or texts".
  test('a clip that appears or disappears, or changes its mode, is another drawing: drawn at once', () => {
    assert.equal(frame(`${FULL} ${BIG}`, `${FULL} clip 0x0 50x50 ${BIG}`, 0.5), null);
    assert.equal(frame(`${FULL} clip 0x0 50x50 ${BIG}`, `${FULL} ${BIG}`, 0.5), null);
    assert.equal(frame(`${FULL} ${AB} union ${BIG}`, `${FULL} ${AB} xor ${BIG}`, 0.5), null);
    region(`${FULL} clip 0x0 50x50 ${BIG}`, inBox([0, 0], [50, 50]));
  });
});

describe('clip: ids, many shapes and two canvases', () => {
  test('two canvases with the same clips have no id in common, and each shape is clipped by its own canvas', () => {
    const src = `${FULL} ${AB} xor ${BIG} push [clip 0x0 10x10 exclude ${BIG}] shadow 2x2 fill-pen linear red blue clip 5x5 9x9 union [${BIG}]`;
    const a = draw(src, undefined, 'canvas-a'), b = draw(src, undefined, 'canvas-b');
    assert.equal(a.error, null); assert.equal(b.error, null);
    valid(a.kids, 'a'); valid(b.kids, 'b');
    const ia = new Set(all(a.kids).map(e => e.attrs.id).filter(Boolean));
    for (const e of all(b.kids)) if (e.attrs.id) assert.ok(!ia.has(e.attrs.id), `id ${e.attrs.id} is on both canvases`);
    for (const e of all(b.kids)) for (const k of ['clip-path', 'filter', 'fill']) {
      const id = ref(e.attrs[k]);
      if (id) assert.ok(!ia.has(id), `canvas b's ${k} url(#${id}) is canvas a's`);
    }
  });
  test('no style element: nothing reaches outside the canvas', () => {
    const k = ok(`${FULL} ${AB} xor ${BIG}`);
    assert.ok(!all(k).some(e => e.tag === 'style'), 'no style element');
  });
  test('a thousand shapes under one clip draw quickly, each clipped', () => {
    const boxes = Array.from({ length: 1000 }, (_, i) => `box ${i % 100}x0 ${(i % 100) + 1}x100`).join(' ');
    const t0 = performance.now();
    const k = ok(`${FULL} clip 0x0 50x100 ${boxes}`);
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `drawn in ${Math.round(ms)} ms`);
    assert.equal(shapes(k).length, 1000);
    for (const s of shapes(k)) {
      const x = Number(s.attrs.x) + 0.5;
      assert.equal(showsAt(k, s, [x, 50]), x < 50, `the box at ${x} ${x < 50 ? 'shows' : 'is hidden'}`);
    }
  });
});
