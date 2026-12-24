// Shadows in the draw dialect, tested from what the documentation promises (docs/ui/10-charts.md
// "Light and shadow" and docs/_reference/21-draw.md "shadow"), on the SVG elements drawSvg returns:
// the filter each shape is drawn through, read as the SVG filter graph a renderer follows.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';

type Spread = { x: number; y: number };
const block = (src: string) => load(`[${src}]`).s.data[0]!;
const draw = (src: string, spread: Spread = { x: 1, y: 1 }, ids = 'tb-draw') => drawSvg(block(src), spread, ids);

function all(els: El[]): El[] {
  const out: El[] = [];
  const walk = (es: El[]): void => { for (const e of es) { out.push(e); walk(e.kids); } };
  walk(els);
  return out;
}

const NOT_SHAPES = ['defs', 'g', 'clipPath', 'filter', 'stop', 'linearGradient', 'radialGradient', 'mask'];
const shapes = (els: El[]) => all(els).filter(e => !NOT_SHAPES.includes(e.tag) && !e.tag.startsWith('fe'));
const filters = (els: El[]) => all(els).filter(e => e.tag === 'filter');

function ref(v: string | undefined): string | null {
  const m = /^url\(#([^)]+)\)$/.exec((v ?? '').trim());
  return m ? m[1]! : null;
}

/** The ancestors of an element, outermost first. */
function path(els: El[], target: El): El[] | null {
  for (const e of els) {
    if (e === target) return [];
    const p = path(e.kids, target);
    if (p) return [e, ...p];
  }
  return null;
}

/** The filter a shape is drawn through, on itself or a group around it; null when none. */
function filterOf(els: El[], shape: El): El | null {
  const chain = [...(path(els, shape) ?? []), shape];
  const withF = chain.filter(e => ref(e.attrs.filter));
  if (withF.length === 0) return null;
  assert.equal(withF.length, 1, 'one filter per shape, not nested ones (they would compound)');
  const id = ref(withF[0]!.attrs.filter)!;
  const f = filters(els).find(x => x.attrs.id === id);
  assert.ok(f, `filter #${id} is defined in the drawing`);
  return f;
}

interface Cast {
  dx: number; dy: number; blur: number;
  /** + grows (dilate), - shrinks (erode), 0 neither. */
  spread: number;
  color: string; alpha: number;
  inset: boolean;
}

/** A flood color as meaning: its color and how much of it shows, unwrapping a mix with transparent. */
function flood(f: El): { color: string; alpha: number } {
  let color = (f.attrs['flood-color'] ?? 'black').trim();
  let alpha = f.attrs['flood-opacity'] !== undefined ? Number(f.attrs['flood-opacity']) : 1;
  const mix = /^color-mix\(\s*in\s+[a-z]+\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*transparent\s*\)$/.exec(color);
  if (mix) { color = mix[1]!; alpha *= Number(mix[2]) / 100; }
  return { color, alpha };
}

/**
 * Reads a filter as what it paints: SourceGraphic in the order of its feMerge, and for every other
 * merged layer, the shadow its primitives make (followed back through in/in2 as SVG does).
 */
function readFilter(f: El): { layers: (Cast | 'shape')[] } {
  const prims = f.kids.filter(k => k.tag.startsWith('fe'));
  const byResult = new Map<string, El>();
  const prevOf = new Map<El, El | null>();
  let prev: El | null = null;
  for (const p of prims) { prevOf.set(p, prev); if (p.attrs.result) byResult.set(p.attrs.result, p); prev = p; }
  const input = (p: El, name: string | undefined): El | string | null => {
    if (name === 'SourceGraphic' || name === 'SourceAlpha') return name;
    if (name !== undefined) { const r = byResult.get(name); assert.ok(r, `filter input ${name} is a result of an earlier primitive`); return r; }
    return prevOf.get(p) ?? 'SourceGraphic';
  };
  const read = (start: El): Cast => {
    const c: Cast = { dx: 0, dy: 0, blur: 0, spread: 0, color: '', alpha: 1, inset: false };
    const seen = new Set<El>();
    let clippedInside = false, flooded = false;
    const walk = (p: El | string | null): void => {
      if (p === null || typeof p === 'string' || seen.has(p)) return;
      seen.add(p);
      if (p.tag === 'feOffset') { c.dx += Number(p.attrs.dx ?? 0); c.dy += Number(p.attrs.dy ?? 0); }
      if (p.tag === 'feGaussianBlur') c.blur = Math.max(c.blur, Number((p.attrs.stdDeviation ?? '0').split(/\s+/)[0]));
      if (p.tag === 'feDropShadow') {
        c.dx += Number(p.attrs.dx ?? 2); c.dy += Number(p.attrs.dy ?? 2);
        c.blur = Number(p.attrs.stdDeviation ?? 2);
        const fl = flood(p); c.color = fl.color; c.alpha = fl.alpha; flooded = true;
      }
      if (p.tag === 'feMorphology') {
        const r = Number(p.attrs.radius ?? 0);
        c.spread += p.attrs.operator === 'dilate' ? r : -r;
      }
      if (p.tag === 'feFlood' && !flooded) {
        // the flood that colors the shadow: the one with an opacity, or the first met
        const fl = flood(p);
        if (c.color === '' || p.attrs['flood-opacity'] !== undefined) { c.color = fl.color; c.alpha = fl.alpha; }
      }
      if (p.tag === 'feComposite' && p.attrs.operator === 'in' && p.attrs.in2 === 'SourceAlpha') clippedInside = true;
      walk(input(p, p.attrs.in));
      if (p.attrs.in2 !== undefined) walk(input(p, p.attrs.in2));
    };
    walk(start);
    c.inset = clippedInside;
    return c;
  };
  const merge = prims.find(p => p.tag === 'feMerge');
  if (!merge) {
    // one primitive chain, e.g. feDropShadow: the shadow under the shape
    const last = prims[prims.length - 1]!;
    return { layers: last.tag === 'feDropShadow' ? [read(last), 'shape'] : [read(last)] };
  }
  const layers = merge.kids.filter(k => k.tag === 'feMergeNode').map(n => {
    if (n.attrs.in === 'SourceGraphic') return 'shape' as const;
    const p = input(merge, n.attrs.in);
    assert.ok(p && typeof p !== 'string', `merge node ${n.attrs.in} is a shadow`);
    return read(p);
  });
  return { layers };
}

/** The shadows of a shape, as painted bottom to top, with 'shape' where the shape itself is painted. */
function castOf(els: El[], shape: El): (Cast | 'shape')[] {
  const f = filterOf(els, shape);
  return f ? readFilter(f).layers : ['shape'];
}
const casts = (layers: (Cast | 'shape')[]) => layers.filter((l): l is Cast => l !== 'shape');

function ok(src: string, spread?: Spread, ids?: string) {
  const r = draw(src, spread, ids);
  assert.equal(r.error, null, `${src} draws without an error: ${r.error}`);
  return r.kids;
}
/** The single shadow on the first shape of a drawing. */
function one(src: string, spread?: Spread): Cast {
  const k = ok(src, spread);
  const c = casts(castOf(k, shapes(k)[0]!));
  assert.equal(c.length, 1, `${src} casts one shadow`);
  return c[0]!;
}
const near = (a: number, b: number, msg: string, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} is not ${b}`);
/** A color word as the plain fill-pen paints it, so the test learns no CSS name of its own. */
function plainColor(word: string): string {
  const k = ok(`fill-pen ${word} box 0x0 1x1`);
  return shapes(k)[0]!.attrs.fill!;
}

describe('shadow: what it casts (21-draw.md shadow)', () => {
  test('the reference example: offset 0x4, blur 8, spread 0, black 20%', () => {
    const c = one('shadow 0x4 8 0 black 20% box 0x0 10x10');
    near(c.dx, 0, 'dx'); near(c.dy, 4, 'dy');
    assert.ok(c.blur > 0, `blurred: stdDeviation ${c.blur}`);
    near(c.spread, 0, 'spread');
    assert.equal(c.color, plainColor('black'));
    near(c.alpha, 0.2, 'black 20%');
    assert.equal(c.inset, false);
  });

  test('the shadow is under the shape: painted before it', () => {
    const k = ok('shadow 0x4 box 0x0 10x10');
    const l = castOf(k, shapes(k)[0]!);
    assert.equal(l.length, 2);
    assert.equal(l[1], 'shape', 'the shape is painted last, on top of its shadow');
  });

  test('with only an offset: no blur, no spread, black with a third of it showing', () => {
    const c = one('shadow 3x5 box 0x0 10x10');
    near(c.dx, 3, 'dx'); near(c.dy, 5, 'dy');
    near(c.blur, 0, 'no blur'); near(c.spread, 0, 'no spread');
    assert.equal(c.color, plainColor('black'));
    near(c.alpha, 1 / 3, 'a third of it showing', 0.01);
  });

  test('a negative offset falls up and left', () => {
    const c = one('shadow -4x-6 box 0x0 10x10');
    near(c.dx, -4, 'dx'); near(c.dy, -6, 'dy');
  });

  test('offset 0x0 is a shadow right under the shape, not an error', () => {
    const c = one('shadow 0x0 6 box 0x0 10x10');
    near(c.dx, 0, 'dx'); near(c.dy, 0, 'dy');
    assert.ok(c.blur > 0);
  });

  test('a bigger blur blurs more', () => {
    const a = one('shadow 0x4 2 box 0x0 10x10').blur, b = one('shadow 0x4 8 box 0x0 10x10').blur, c = one('shadow 0x4 40 box 0x0 10x10').blur;
    assert.ok(a > 0 && a < b && b < c, `blurs 2, 8, 40 give ${a}, ${b}, ${c}`);
  });

  test('blur 0 is sharp', () => {
    near(one('shadow 0x4 0 box 0x0 10x10').blur, 0, 'blur 0');
  });

  test('a blur below 0 counts as 0', () => {
    near(one('shadow 0x4 -5 box 0x0 10x10').blur, 0, 'blur -5');
  });

  test('a blur above 470 counts as 470', () => {
    const at = one('shadow 0x4 470 box 0x0 10x10').blur;
    assert.ok(at > one('shadow 0x4 400 box 0x0 10x10').blur, '470 blurs more than 400');
    near(one('shadow 0x4 471 box 0x0 10x10').blur, at, 'blur 471');
    near(one('shadow 0x4 10000 box 0x0 10x10').blur, at, 'blur 10000');
  });

  test('spread makes the shadow bigger than the shape, and less than 0 smaller', () => {
    near(one('shadow 0x4 0 5 box 0x0 10x10').spread, 5, 'spread 5 grows it by 5');
    near(one('shadow 0x4 0 -3 box 0x0 10x10').spread, -3, 'spread -3 shrinks it by 3');
    near(one('shadow 0x4 0 0 box 0x0 10x10').spread, 0, 'spread 0');
  });

  test('a theme role colors it, the same color the plain pen uses', () => {
    for (const w of ['primary', 'danger', 'raised', 'navy', 'teal']) {
      const c = one(`shadow 0x4 2 0 ${w} box 0x0 10x10`);
      assert.equal(c.color, plainColor(w), w);
    }
  });

  test('a color with no percent shows all of it', () => {
    near(one('shadow 0x4 2 0 navy box 0x0 10x10').alpha, 1, 'navy');
  });

  test('the color may follow the offset straight away, or the blur', () => {
    const a = one('shadow 0x4 red box 0x0 10x10');
    assert.equal(a.color, plainColor('red')); near(a.blur, 0, 'no blur');
    const b = one('shadow 0x4 6 red 50% box 0x0 10x10');
    assert.equal(b.color, plainColor('red')); assert.ok(b.blur > 0); near(b.alpha, 0.5, 'red 50%');
  });

  test('a percent above 100% shows all of the color, one below 0 none, 0% none', () => {
    near(one('shadow 0x4 0 0 navy 150% box 0x0 10x10').alpha, 1, '150%');
    near(one('shadow 0x4 0 0 navy -20% box 0x0 10x10').alpha, 0, '-20%');
    near(one('shadow 0x4 0 0 navy 0% box 0x0 10x10').alpha, 0, '0%');
  });

  test('off as the color casts a shadow that shows nothing', () => {
    const k = ok('shadow 0x4 4 0 off box 0x0 10x10');
    for (const c of casts(castOf(k, shapes(k)[0]!))) near(c.alpha, 0, 'off shows nothing');
    assert.ok(castOf(k, shapes(k)[0]!).includes('shape'), 'the shape is still painted');
  });

  test('inset casts it inside the shape, over it', () => {
    const k = ok('shadow 0x2 6 0 primary 60% inset box 0x0 10x10');
    const l = castOf(k, shapes(k)[0]!);
    const i = l.findIndex(x => x !== 'shape');
    const s = l.indexOf('shape');
    assert.ok(s >= 0 && i > s, `the inset shadow is painted over the shape: ${JSON.stringify(l)}`);
    const c = l[i] as Cast;
    assert.equal(c.inset, true, 'kept inside the shape (composited in SourceAlpha)');
    near(c.dy, 2, 'dy'); assert.ok(c.blur > 0); near(c.alpha, 0.6, '60%');
    assert.equal(c.color, plainColor('primary'));
  });

  test('inset with only an offset', () => {
    const c = one('shadow 2x2 inset box 0x0 10x10');
    assert.equal(c.inset, true);
    near(c.dx, 2, 'dx'); near(c.dy, 2, 'dy');
  });

  test('a line casts one too', () => {
    const k = ok('pen red line-width 3 shadow 0x4 line 0x0 10x10');
    const c = casts(castOf(k, shapes(k)[0]!));
    assert.equal(c.length, 1); near(c[0]!.dy, 4, 'dy');
  });

  test('text casts one too', () => {
    const k = ok('shadow 1x2 text 0x0 "Lifted"');
    const t = shapes(k).find(s => s.tag === 'text')!;
    assert.ok(t, 'text is drawn');
    const c = casts(castOf(k, t));
    assert.equal(c.length, 1); near(c[0]!.dx, 1, 'dx'); near(c[0]!.dy, 2, 'dy');
  });

  test('every kind of shape after it casts one', () => {
    const k = ok('shadow 0x4 box 0x0 4x4 triangle 0x0 4x0 2x4 polygon 0x0 4x0 4x4 circle 5x5 2 ellipse 0x0 4x2 arc 5x5 3x3 0 90 closed curve 0x0 5x5 10x0 line 0x0 1x1');
    const s = shapes(k);
    assert.ok(s.length >= 8);
    for (const e of s) assert.equal(casts(castOf(k, e)).length, 1, `${e.tag} casts a shadow`);
  });

  test('zero-size shapes with a shadow draw without an error', () => {
    ok('shadow 0x4 8 box 0x0 0x0 circle 5x5 0 ellipse 0x0 0x5 line 3x3 3x3');
  });

  test('shapes before it cast none', () => {
    const k = ok('box 0x0 1x1 shadow 0x4 box 0x0 1x1');
    const [a, b] = shapes(k);
    assert.equal(filterOf(k, a!), null);
    assert.equal(casts(castOf(k, b!)).length, 1);
  });
});

describe('shadow: adding up, off and push', () => {
  test('each shadow adds one to those in force, the first on top', () => {
    const k = ok('shadow 1x1 shadow 5x5 4 0 red 50% box 0x0 10x10');
    const l = castOf(k, shapes(k)[0]!);
    const c = casts(l);
    assert.equal(c.length, 2);
    assert.equal(l[l.length - 1], 'shape', 'both under the shape');
    // painted bottom to top: the second (5x5) first, the first (1x1) over it
    near(c[0]!.dx, 5, 'the second shadow is painted first, at the bottom');
    near(c[1]!.dx, 1, 'the first shadow is painted over it');
    assert.equal(c[0]!.color, plainColor('red'));
  });

  test('outer and inset shadows together: outer under the shape, inset over it', () => {
    const k = ok('shadow 0x4 8 shadow 0x2 2 0 navy inset box 0x0 10x10');
    const l = castOf(k, shapes(k)[0]!);
    const s = l.indexOf('shape');
    const before = casts(l.slice(0, s)), after = casts(l.slice(s + 1));
    assert.equal(before.length, 1); assert.equal(before[0]!.inset, false);
    assert.equal(after.length, 1); assert.equal(after[0]!.inset, true);
  });

  test('shadow off takes them all away', () => {
    const k = ok('shadow 1x1 shadow 2x2 box 0x0 1x1 shadow off box 0x0 1x1 circle 1x1 1');
    const [a, b, c] = shapes(k);
    assert.equal(casts(castOf(k, a!)).length, 2);
    assert.equal(filterOf(k, b!), null, 'no filter after shadow off');
    assert.equal(filterOf(k, c!), null);
  });

  test('shadow off then a new one casts only the new one', () => {
    const k = ok('shadow 1x1 shadow off shadow 0x9 box 0x0 1x1');
    const c = casts(castOf(k, shapes(k)[0]!));
    assert.equal(c.length, 1); near(c[0]!.dy, 9, 'dy');
  });

  test('a push keeps its own: shadows set inside end with it', () => {
    const k = ok('push [shadow 0x4 box 0x0 1x1] box 0x0 1x1');
    const [a, b] = shapes(k);
    assert.equal(casts(castOf(k, a!)).length, 1);
    assert.equal(filterOf(k, b!), null);
  });

  test('shadows in force before a push are cast inside it, and one added inside adds to them', () => {
    const k = ok('shadow 0x4 push [box 0x0 1x1 shadow 2x2 circle 1x1 1] box 0x0 1x1');
    const [a, b, c] = shapes(k);
    assert.equal(casts(castOf(k, a!)).length, 1);
    assert.equal(casts(castOf(k, b!)).length, 2);
    const after = casts(castOf(k, c!));
    assert.equal(after.length, 1); near(after[0]!.dy, 4, 'the outer shadow is back after the push');
  });

  test('shadow off inside a push ends with it', () => {
    const k = ok('shadow 0x4 push [shadow off box 0x0 1x1] box 0x0 1x1');
    const [a, b] = shapes(k);
    assert.equal(filterOf(k, a!), null);
    assert.equal(casts(castOf(k, b!)).length, 1);
  });

  test('nested pushes each keep their own', () => {
    const k = ok('shadow 1x1 push [shadow 2x2 push [shadow 3x3 box 0x0 1x1] box 0x0 1x1] box 0x0 1x1');
    const n = shapes(k).map(s => casts(castOf(k, s)).length);
    assert.deepEqual(n, [3, 2, 1]);
  });

  test('the docs example draws: a lifted card, a pressed card, and text with no shadow (10-charts.md)', () => {
    const k = ok(`pen off fill-pen raised
        shadow 0x6 14 0 black 18%
        box 20x20 130x100 12
        shadow off shadow 0x2 6 0 primary 60% inset
        box 170x20 280x100 12
        shadow off pen text font [size: 14]
        text 40x52 "Lifted"
        text 190x52 "Pressed"`);
    const s = shapes(k);
    const lifted = casts(castOf(k, s[0]!)), pressed = casts(castOf(k, s[1]!));
    assert.equal(lifted.length, 1); assert.equal(lifted[0]!.inset, false); near(lifted[0]!.dy, 6, 'dy'); near(lifted[0]!.alpha, 0.18, '18%');
    assert.equal(pressed.length, 1); assert.equal(pressed[0]!.inset, true); near(pressed[0]!.alpha, 0.6, '60%');
    for (const t of s.filter(e => e.tag === 'text')) assert.equal(filterOf(k, t), null, 'text after shadow off has none');
  });
});

describe('shadow: transforms and stretching', () => {
  /** Whether the shape (with its filter) is inside a group transformed by the given SVG transform kind. */
  const under = (k: El[], s: El, kind: string) =>
    [...(path(k, s) ?? []), s].some(e => (e.attrs.transform ?? '').includes(kind));

  for (const [cmd, kind] of [['rotate 30 5x5', 'rotate'], ['scale 2', 'scale'], ['translate 10x10', 'translate']] as const) {
    test(`after ${cmd} the shadow is in the drawing's own space: the filter acts inside the transform, so it turns, grows and moves with the shape`, () => {
      for (const src of [`${cmd} shadow 0x4 3 2 box 0x0 10x10`, `shadow 0x4 3 2 ${cmd} box 0x0 10x10`]) {
        const k = ok(src);
        const s = shapes(k)[0]!;
        const c = casts(castOf(k, s));
        assert.equal(c.length, 1, src);
        // the filter's offset is written in the shape's own units and the transform applies to it
        near(c[0]!.dx, 0, `${src}: dx stays 0 in the shape's space`); near(c[0]!.dy, 4, `${src}: dy stays 4 in the shape's space`);
        near(c[0]!.spread, 2, `${src}: spread`);
        assert.ok(under(k, s, kind), `${src}: the shape and its filter are under the ${kind}`);
        const holder = [...(path(k, s) ?? []), s].find(e => ref(e.attrs.filter))!;
        const tIdx = [...(path(k, s) ?? []), s].findIndex(e => (e.attrs.transform ?? '').includes(kind));
        const fIdx = [...(path(k, s) ?? []), s].indexOf(holder);
        assert.ok(fIdx >= tIdx, `${src}: the filter is not outside the transform (it would not turn with it)`);
      }
    });
  }

  test('a canvas drawn wider than its size spreads the points but not the shadow', () => {
    const k = ok('shadow 3x4 2 1 box 0x0 10x10 line 0x0 10x10', { x: 3, y: 1 });
    for (const s of shapes(k)) {
      const c = casts(castOf(k, s))[0]!;
      near(c.dx, 3, `${s.tag}: dx is not stretched`); near(c.dy, 4, `${s.tag}: dy`);
      near(c.spread, 1, `${s.tag}: spread is not stretched`);
      near(c.blur, one('shadow 3x4 2 1 box 0x0 10x10').blur, `${s.tag}: blur is not stretched`);
    }
    const plain = ok('box 0x0 10x10', { x: 3, y: 1 });
    assert.equal(shapes(k)[0]!.attrs.width, shapes(plain)[0]!.attrs.width, 'the shape itself is spread as without a shadow');
  });
});

describe('shadow: filters, ids, many shapes and two canvases', () => {
  test('a thousand boxes under one shadow share one filter', () => {
    const boxes = Array.from({ length: 1000 }, (_, i) => `box ${i}x0 ${i + 1}x1`).join(' ');
    const k = ok(`shadow 0x4 8 ${boxes}`);
    assert.equal(shapes(k).length, 1000);
    assert.equal(filters(k).length, 1, 'one filter, not one per shape');
    for (const s of shapes(k)) assert.ok(filterOf(k, s));
  });

  test('distinct shadows get distinct filters, each with its own numbers', () => {
    const k = ok('shadow 0x4 box 0x0 1x1 shadow off shadow 0x8 red box 0x0 1x1');
    const [a, b] = shapes(k);
    const fa = filterOf(k, a!)!, fb = filterOf(k, b!)!;
    assert.notEqual(fa.attrs.id, fb.attrs.id);
    near(casts(castOf(k, a!))[0]!.dy, 4, 'first'); near(casts(castOf(k, b!))[0]!.dy, 8, 'second');
  });

  test('the same shadows set again share a filter', () => {
    const k = ok('shadow 0x4 box 0x0 1x1 shadow off box 0x0 1x1 shadow 0x4 box 0x0 1x1 push [box 0x0 1x1]');
    const s = shapes(k);
    assert.equal(filterOf(k, s[0]!)!.attrs.id, filterOf(k, s[2]!)!.attrs.id);
    assert.equal(filterOf(k, s[0]!)!.attrs.id, filterOf(k, s[3]!)!.attrs.id);
    assert.equal(filters(k).length, 1);
  });

  test('ids in a drawing are unique, with gradients and shadows together', () => {
    const k = ok('shadow 0x4 fill-pen linear red blue box 0x0 1x1 shadow 2x2 inset pen radial red blue circle 1x1 1 push [shadow off shadow 1x1 box 0x0 1x1]');
    const ids = all(k).map(e => e.attrs.id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length, `ids ${ids.join(' ')}`);
  });

  test('drawing the same block again on the same canvas gives the same filter ids', () => {
    const src = 'shadow 0x4 8 box 0x0 10x10 shadow 2x2 inset circle 5x5 4';
    const a = ok(src, undefined, 'canvas-a'), b = ok(src, undefined, 'canvas-a');
    assert.deepEqual(filters(a).map(f => f.attrs.id), filters(b).map(f => f.attrs.id));
    assert.deepEqual(shapes(a).map(s => s.attrs.filter), shapes(b).map(s => s.attrs.filter));
  });

  test('a drawing of the same shape with other numbers and colors keeps the filter ids', () => {
    const a = ok('shadow 0x4 8 0 black 20% box 0x0 10x10', undefined, 'canvas-a');
    const b = ok('shadow 3x9 2 4 navy 80% box 0x0 20x10', undefined, 'canvas-a');
    assert.deepEqual(filters(a).map(f => f.attrs.id), filters(b).map(f => f.attrs.id));
  });

  test('two canvases with the same drawing have no id in common, and each shape uses its own canvas\'s filter', () => {
    const src = 'shadow 0x4 8 box 0x0 10x10 shadow 2x2 inset circle 5x5 4';
    const a = ok(src, undefined, 'canvas-a'), b = ok(src, undefined, 'canvas-b');
    const ia = new Set(all(a).map(e => e.attrs.id).filter(Boolean));
    for (const e of all(b)) if (e.attrs.id) assert.ok(!ia.has(e.attrs.id), `id ${e.attrs.id} is on both canvases`);
    for (const s of shapes(b)) assert.ok(filterOf(b, s), `canvas b's ${s.tag} uses a filter defined on canvas b`);
  });
});

describe('shadow: errors (21-draw.md shadow)', () => {
  test('shadow with no offset is an error that names shadow', () => {
    for (const src of ['shadow box 0x0 1x1', 'shadow', 'shadow red box 0x0 1x1', 'shadow 4 box 0x0 1x1']) {
      const r = draw(src);
      assert.ok(r.error, `${src} is an error`);
      assert.match(r.error!, /shadow/, `${src}: ${r.error}`);
    }
  });

  test('a word after the offset that is no number, color or inset ends the shadow and is read as the next command', () => {
    const k = ok('shadow 0x4 box 0x0 1x1');
    assert.equal(casts(castOf(k, shapes(k)[0]!)).length, 1);
    const k2 = ok('shadow 0x4 6 pen red box 0x0 1x1');
    const s = shapes(k2)[0]!;
    assert.equal(s.attrs.stroke, plainColor('red'), 'pen red was read as a command');
    assert.ok(casts(castOf(k2, s))[0]!.blur > 0);
  });

  test('an unknown word after the offset is read as a command, so it is an error that names it', () => {
    const r = draw('shadow 0x4 blorange box 0x0 1x1');
    assert.ok(r.error, 'an error');
    assert.ok(r.error!.includes('blorange'), `names blorange: ${r.error}`);
  });

  test('shadow off then numbers is not read as a shadow', () => {
    const r = draw('shadow off 0x4 box 0x0 1x1');
    assert.ok(r.error, `shadow off takes nothing after it: ${r.error}`);
  });
});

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

  test('a shadow added, removed, or turned inset: drawn at once, or every frame stays valid', () => {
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
});
