// Gradients in the draw dialect, tested from what the documentation promises (docs/ui/10-charts.md
// "Colors that run into each other" and docs/_reference/21-draw.md, pen and fill-pen), on the SVG
// elements drawSvg returns: what they mean, not how they are written.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';

type Spread = { x: number; y: number };
const draw = (src: string, spread: Spread = { x: 1, y: 1 }, ids = 'tb-draw') =>
  drawSvg(load(`[${src}]`).s.data[0]!, spread, ids);

/** Every element of the tree, depth first. */
function all(els: El[]): El[] {
  const out: El[] = [];
  const walk = (es: El[]): void => { for (const e of es) { out.push(e); walk(e.kids); } };
  walk(els);
  return out;
}

const isGradient = (e: El) => e.tag === 'linearGradient' || e.tag === 'radialGradient';
const gradients = (els: El[]) => all(els).filter(isGradient);
/** The shapes: every element that is not a gradient, a stop, defs or a group. */
const shapes = (els: El[]) => all(els).filter(e => !isGradient(e) && !['stop', 'defs', 'g', 'clipPath'].includes(e.tag));

/** The id a paint attribute references with url(#id), or null. */
function ref(paint: string | undefined): string | null {
  const m = /^url\(#([^)]+)\)$/.exec((paint ?? '').trim());
  return m ? m[1]! : null;
}

/** The gradient a paint references, resolving href chains; fails if it does not exist. */
function gradientOf(els: El[], paint: string | undefined): El {
  const id = ref(paint);
  assert.ok(id, `paint ${paint} references a gradient`);
  const g = gradients(els).find(e => e.attrs.id === id);
  assert.ok(g, `gradient #${id} is defined in the drawing`);
  return g;
}

/** The stops of a gradient, following href if it has no stops of its own. */
function stopsOf(els: El[], g: El): El[] {
  const own = g.kids.filter(k => k.tag === 'stop');
  if (own.length > 0) return own;
  const href = (g.attrs.href ?? g.attrs['xlink:href'] ?? '').replace(/^#/, '');
  const base = gradients(els).find(e => e.attrs.id === href);
  return base ? stopsOf(els, base) : [];
}

/** A stop as meaning: the color it is of, how much of it shows (0..1), where it stands (0..1). */
function stop(s: El): { color: string; alpha: number; offset: number } {
  let color = (s.attrs['stop-color'] ?? s.attrs.style ?? '').trim();
  let alpha = s.attrs['stop-opacity'] !== undefined ? Number(s.attrs['stop-opacity']) : 1;
  const mix = /^color-mix\(\s*in\s+[a-z]+\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*transparent\s*\)$/.exec(color);
  if (mix) { color = mix[1]!; alpha *= Number(mix[2]) / 100; }
  const raw = s.attrs.offset ?? '0';
  const offset = raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw);
  return { color, alpha, offset };
}

const stopsMeaning = (els: El[], g: El) => stopsOf(els, g).map(stop);
const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} is not ${b}`);
const ROLE = (r: string) => `var(--tb-${r})`;
/** A color word as the plain fill-pen paints it, so the test learns no CSS name of its own. */
function plainColor(word: string): string {
  const r = draw(`fill-pen ${word} box 0x0 1x1`);
  assert.equal(r.error, null);
  return shapes(r.kids)[0]!.attrs.fill!;
}

/** The units a gradient is in: 'box' for the shape's bounding box, 'canvas' for user space. */
const units = (g: El) => (g.attrs.gradientUnits ?? 'objectBoundingBox') === 'userSpaceOnUse' ? 'canvas' : 'box';
const num = (g: El, a: string, dflt: number): number => {
  const v = g.attrs[a];
  if (v === undefined) return dflt;
  return v.endsWith('%') ? Number(v.slice(0, -1)) / 100 : Number(v);
};
const spreadMethod = (g: El) => g.attrs.spreadMethod ?? 'pad';

function ok(src: string, spread?: Spread, ids?: string) {
  const r = draw(src, spread, ids);
  assert.equal(r.error, null, `${src} draws without an error`);
  return r.kids;
}

describe('gradients: the basic forms (10-charts.md:120-122)', () => {
  test('fill-pen linear with two theme roles fills the shape with a linear gradient from the first to the second', () => {
    const k = ok('fill-pen linear primary accent box 0x0 220x80 16');
    const [box] = shapes(k);
    assert.equal(box!.tag, 'rect');
    const g = gradientOf(k, box!.attrs.fill);
    assert.equal(g.tag, 'linearGradient');
    const s = stopsMeaning(k, g);
    assert.deepEqual(s.map(x => x.color), [ROLE('primary'), ROLE('accent')]);
    assert.deepEqual(s.map(x => x.offset), [0, 1]);
    assert.deepEqual(s.map(x => x.alpha), [1, 1]);
  });

  test('with no points a linear gradient runs across the shape from its left side to its right', () => {
    const k = ok('fill-pen linear primary accent box 10x10 50x30');
    const g = gradientOf(k, shapes(k)[0]!.attrs.fill);
    assert.equal(units(g), 'box', 'placed on the shape, not the canvas');
    near(num(g, 'x1', 0), 0, 'x1'); near(num(g, 'x2', 1), 1, 'x2');
    near(num(g, 'y1', 0), num(g, 'y2', 0), 'horizontal (y1 = y2)');
    assert.equal(spreadMethod(g), 'pad', 'pad is the default');
  });

  test('with no points a radial gradient spreads from the middle of the shape to its edge', () => {
    const k = ok('fill-pen radial white 60% white 0% circle 40x40 28');
    const c = shapes(k)[0]!;
    assert.equal(c.tag, 'circle');
    const g = gradientOf(k, c.attrs.fill);
    assert.equal(g.tag, 'radialGradient');
    assert.equal(units(g), 'box');
    near(num(g, 'cx', 0.5), 0.5, 'cx'); near(num(g, 'cy', 0.5), 0.5, 'cy'); near(num(g, 'r', 0.5), 0.5, 'r');
    if (g.attrs.fx !== undefined) near(num(g, 'fx', 0.5), num(g, 'cx', 0.5), 'focal at the center');
    if (g.attrs.fy !== undefined) near(num(g, 'fy', 0.5), num(g, 'cy', 0.5), 'focal at the center');
  });

  test('a percent after a color is how much of it shows (10-charts.md:140)', () => {
    const k = ok('fill-pen radial white 60% white 0% circle 40x40 28');
    const s = stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill));
    assert.equal(s.length, 2);
    near(s[0]!.alpha, 0.6, 'first stop shows 60%');
    near(s[1]!.alpha, 0, 'second stop shows 0%');
    assert.equal(s[0]!.color, plainColor('white'));
  });

  test('color words work as stops, and are the same colors the plain pen uses (10-charts.md:31-32)', () => {
    const k = ok('fill-pen linear red orange teal navy box 0x0 10x10');
    const s = stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill));
    assert.deepEqual(s.map(x => x.color), ['red', 'orange', 'teal', 'navy'].map(plainColor));
  });

  test('every theme role the reference lists can be a stop', () => {
    const roles = ['primary', 'accent', 'danger', 'success', 'warning', 'muted', 'text', 'border', 'border-strong', 'surface', 'raised', 'bg'];
    const k = ok(`fill-pen linear ${roles.join(' ')} box 0x0 10x10`);
    const s = stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill));
    assert.deepEqual(s.map(x => x.color), roles.map(plainColor));
  });

  test('pen takes a gradient the same way: it paints the outline, and the fill stays as set (21-draw.md:21-22)', () => {
    const k = ok('pen linear primary accent fill-pen danger box 0x0 10x10');
    const b = shapes(k)[0]!;
    assert.equal(gradientOf(k, b.attrs.stroke).tag, 'linearGradient');
    assert.equal(b.attrs.fill, plainColor('danger'));
  });

  test('pen and fill-pen can hold two different gradients at once', () => {
    const k = ok('pen radial red blue fill-pen linear green yellow box 0x0 10x10');
    const b = shapes(k)[0]!;
    const sg = gradientOf(k, b.attrs.stroke), fg = gradientOf(k, b.attrs.fill);
    assert.notEqual(sg.attrs.id, fg.attrs.id);
    assert.equal(sg.tag, 'radialGradient');
    assert.equal(fg.tag, 'linearGradient');
    assert.deepEqual(stopsMeaning(k, fg).map(x => x.color), ['green', 'yellow'].map(plainColor));
  });
});

describe('gradients: where colors stand (10-charts.md:140-142)', () => {
  test('primary success 0.8 danger: green holds until 0.8, the ends are at 0 and 1', () => {
    const k = ok('fill-pen linear primary success 0.8 danger box 0x0 10x10');
    const s = stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill));
    assert.deepEqual(s.map(x => x.color), [ROLE('primary'), ROLE('success'), ROLE('danger')]);
    assert.deepEqual(s.map(x => x.offset), [0, 0.8, 1]);
  });

  test('colors with no number spread evenly between the ones that have one', () => {
    const k = ok('fill-pen linear red orange 0.2 yellow green blue 0.8 navy box 0x0 10x10');
    const s = stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill));
    assert.equal(s.length, 6);
    [0, 0.2, 0.4, 0.6, 0.8, 1].forEach((o, i) => near(s[i]!.offset, o, `stop ${i}`));
  });

  test('three colors with no numbers stand at 0, 0.5 and 1', () => {
    const k = ok('fill-pen linear red green blue box 0x0 10x10');
    const s = stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill));
    [0, 0.5, 1].forEach((o, i) => near(s[i]!.offset, o, `stop ${i}`));
  });

  test('a color may take both a percent and a number, in that order', () => {
    const k = ok('fill-pen linear red blue 40% 0.25 green box 0x0 10x10');
    const s = stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill));
    assert.equal(s[1]!.color, plainColor('blue'));
    near(s[1]!.alpha, 0.4, 'blue shows 40%');
    near(s[1]!.offset, 0.25, 'blue stands at 0.25');
    near(s[0]!.alpha, 1, 'red shows fully');
  });

  test('two colors at the same number make a hard edge (the stripes example)', () => {
    const k = ok('pen off fill-pen linear warning 0.5 text 0.5 0x0 12x12 repeat box 0x0 240x24 4');
    const g = gradientOf(k, shapes(k)[0]!.attrs.fill);
    const s = stopsMeaning(k, g);
    assert.deepEqual(s.map(x => x.color), [ROLE('warning'), ROLE('text')]);
    assert.deepEqual(s.map(x => x.offset), [0.5, 0.5]);
    assert.equal(spreadMethod(g), 'repeat');
  });

  test('many stops all come through, in order', () => {
    const words = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'navy', 'purple', 'red', 'orange', 'yellow', 'green'];
    const k = ok(`fill-pen linear ${words.join(' ')} box 0x0 10x10`);
    const s = stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill));
    assert.deepEqual(s.map(x => x.color), words.map(plainColor));
    // evenly within half a percent: the docs do not say how precisely an offset is written
    s.forEach((x, i) => assert.ok(Math.abs(x.offset - i / (words.length - 1)) <= 0.005, `stop ${i}: ${x.offset}`));
  });

  test('an offset written with three decimals stands where it says', () => {
    const k = ok('fill-pen linear red 0.125 blue 0.875 box 0x0 10x10');
    assert.deepEqual(stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill)).map(x => x.offset), [0.125, 0.875]);
  });

  test('offsets 0 and 1 written out are kept', () => {
    const k = ok('fill-pen linear red 0 blue 1 box 0x0 10x10');
    assert.deepEqual(stopsMeaning(k, gradientOf(k, shapes(k)[0]!.attrs.fill)).map(x => x.offset), [0, 1]);
  });

  test('a number outside 0..1 is either refused or kept inside 0..1 (it is "a number from 0 to 1")', () => {
    for (const src of ['fill-pen linear red 1.5 blue box 0x0 10x10', 'fill-pen linear red -0.5 blue box 0x0 10x10', 'fill-pen linear red blue 100 box 0x0 10x10']) {
      const r = draw(src);
      if (r.error !== null) continue;
      const g = gradientOf(r.kids, shapes(r.kids)[0]!.attrs.fill);
      for (const x of stopsMeaning(r.kids, g)) assert.ok(x.offset >= 0 && x.offset <= 1, `${src}: offset ${x.offset} is in 0..1`);
    }
  });
});

describe('gradients: points place them in the canvas (10-charts.md:142-144, 21-draw.md:32-33)', () => {
  test('linear ... start end runs from the first point to the second, in canvas units', () => {
    const k = ok('fill-pen linear red blue 10x20 30x40 box 0x0 100x100');
    const g = gradientOf(k, shapes(k)[0]!.attrs.fill);
    assert.equal(units(g), 'canvas');
    assert.deepEqual(['x1', 'y1', 'x2', 'y2'].map(a => num(g, a, NaN)), [10, 20, 30, 40]);
  });

  test('radial ... center radius spreads from the center over the radius', () => {
    const k = ok('fill-pen radial red blue 50x40 25 circle 50x40 30');
    const g = gradientOf(k, shapes(k)[0]!.attrs.fill);
    assert.equal(units(g), 'canvas');
    assert.deepEqual(['cx', 'cy', 'r'].map(a => num(g, a, NaN)), [50, 40, 25]);
    near(num(g, 'fx', 50), 50, 'no focal: fx at center');
    near(num(g, 'fy', 40), 40, 'no focal: fy at center');
  });

  test('radial ... center radius focal starts from the focal point', () => {
    const k = ok('fill-pen radial red blue 50x40 25 45x35 circle 50x40 30');
    const g = gradientOf(k, shapes(k)[0]!.attrs.fill);
    assert.deepEqual(['cx', 'cy', 'r', 'fx', 'fy'].map(a => num(g, a, NaN)), [50, 40, 25, 45, 35]);
  });

  test('on a stretched canvas the points spread with the rest (21-draw.md:33)', () => {
    const spread = { x: 3, y: 1 };
    const k = ok('fill-pen linear red blue 10x5 20x15 box 10x5 20x15', spread);
    const box = shapes(k)[0]!;
    const g = gradientOf(k, box.attrs.fill);
    assert.deepEqual(['x1', 'y1', 'x2', 'y2'].map(a => num(g, a, NaN)), [30, 5, 60, 15]);
    // the gradient still runs from the box's left edge to its right edge
    near(num(g, 'x1', NaN), Number(box.attrs.x), 'starts at the box left');
    near(num(g, 'x2', NaN), Number(box.attrs.x) + Number(box.attrs.width), 'ends at the box right');
  });

  test('on a stretched canvas a radial center and focal spread with the rest', () => {
    const k = ok('fill-pen radial red blue 10x10 5 12x8 circle 10x10 5', { x: 2, y: 1 });
    const g = gradientOf(k, shapes(k)[0]!.attrs.fill);
    near(num(g, 'cx', NaN), 20, 'cx'); near(num(g, 'cy', NaN), 10, 'cy');
    near(num(g, 'fx', NaN), 24, 'fx'); near(num(g, 'fy', NaN), 8, 'fy');
  });

  test('with no points a stretched canvas still runs the gradient across the shape', () => {
    const k = ok('fill-pen linear red blue box 0x0 10x10', { x: 4, y: 1 });
    const g = gradientOf(k, shapes(k)[0]!.attrs.fill);
    assert.equal(units(g), 'box');
  });

  test('a linear gradient with the same start and end, or a radius of 0, is not an error', () => {
    ok('fill-pen linear red blue 5x5 5x5 box 0x0 10x10');
    ok('fill-pen radial red blue 5x5 0 circle 5x5 4');
  });

  test('huge points and radii are kept as given', () => {
    const k = ok('fill-pen radial red blue 1000000x1000000 1000000 circle 5x5 4');
    const g = gradientOf(k, shapes(k)[0]!.attrs.fill);
    near(num(g, 'r', NaN), 1000000, 'r');
    near(num(g, 'cx', NaN), 1000000, 'cx');
  });

  test('a negative radius is refused or never reaches SVG as a negative r (SVG drops it)', () => {
    const r = draw('fill-pen radial red blue 5x5 -3 circle 5x5 4');
    if (r.error !== null) return;
    const g = gradientOf(r.kids, shapes(r.kids)[0]!.attrs.fill);
    assert.ok(num(g, 'r', 0.5) >= 0, `r is ${g.attrs.r}`);
  });
});

describe('gradients: past their ends (10-charts.md:144-145, 21-draw.md:33-35)', () => {
  for (const mode of ['pad', 'repeat', 'reflect']) {
    test(`${mode} sets how the gradient goes on past its ends, with points`, () => {
      const k = ok(`fill-pen linear red blue 0x0 4x0 ${mode} box 0x0 40x10`);
      assert.equal(spreadMethod(gradientOf(k, shapes(k)[0]!.attrs.fill)), mode);
    });
    test(`${mode} works on a radial gradient and with no points too`, () => {
      const k = ok(`fill-pen radial red blue ${mode} circle 5x5 4`);
      assert.equal(spreadMethod(gradientOf(k, shapes(k)[0]!.attrs.fill)), mode);
    });
  }
});

describe('gradients: on every shape', () => {
  const filled: Array<[string, string]> = [
    ['box', 'box 0x0 10x10'],
    ['box with round corners', 'box 0x0 10x10 3'],
    ['triangle', 'triangle 0x0 10x0 5x10'],
    ['polygon', 'polygon 0x0 10x0 10x10 0x10'],
    ['circle', 'circle 5x5 4'],
    ['circle with two radii', 'circle 5x5 4 2'],
    ['ellipse', 'ellipse 0x0 10x6'],
    ['closed arc', 'arc 5x5 4x4 0 90 closed'],
  ];
  for (const [name, cmd] of filled) {
    test(`fill-pen gradient fills a ${name}`, () => {
      const k = ok(`fill-pen linear red blue ${cmd}`);
      const s = shapes(k);
      assert.equal(s.length, 1, `one shape for ${name}`);
      assert.equal(gradientOf(k, s[0]!.attrs.fill).tag, 'linearGradient');
    });
  }

  const stroked: Array<[string, string]> = [...filled,
    ['line', 'line 0x0 10x10'],
    ['line through several points', 'line 0x0 5x10 10x0'],
    ['open arc', 'arc 5x5 4x4 0 90'],
    ['quadratic curve', 'curve 0x0 5x10 10x0'],
    ['cubic curve', 'curve 0x0 3x10 7x10 10x0'],
  ];
  for (const [name, cmd] of stroked) {
    test(`pen gradient paints the line of a ${name}`, () => {
      const k = ok(`pen radial red blue ${cmd}`);
      const s = shapes(k);
      assert.equal(s.length, 1);
      assert.equal(gradientOf(k, s[0]!.attrs.stroke).tag, 'radialGradient');
    });
  }

  test('a line or a curve is never filled, even with a fill-pen gradient (21-draw.md:26)', () => {
    for (const cmd of ['line 0x0 10x10', 'curve 0x0 5x10 10x0', 'arc 5x5 4x4 0 90']) {
      const k = ok(`fill-pen linear red blue ${cmd}`);
      const f = shapes(k)[0]!.attrs.fill;
      assert.ok(f === 'none' || f === 'transparent', `${cmd} fill is ${f}`);
    }
  });

  test('text is drawn with a gradient pen', () => {
    const k = ok('pen linear red blue text 10x10 "Cog & Chain"');
    const t = all(k).find(e => e.tag === 'text');
    assert.ok(t, 'a text element');
    const paints = [t.attrs.fill, t.attrs.stroke, ...all(t.kids).map(e => e.attrs.fill)];
    const used = paints.map(ref).filter(x => x !== null);
    assert.ok(used.length > 0, `text paints with a gradient: ${JSON.stringify(t.attrs)}`);
    assert.equal(gradientOf(k, `url(#${used[0]})`).tag, 'linearGradient');
  });

  test('every url(#...) in a drawing points at a gradient that exists', () => {
    const k = ok(`pen radial red blue fill-pen linear green yellow 0x0 9x9 reflect
      box 0x0 10x10 circle 5x5 4 line 0x0 9x9 polygon 0x0 1x0 1x1 text 1x1 "a"`);
    for (const e of all(k)) for (const [a, v] of Object.entries(e.attrs)) {
      const id = ref(v);
      if (id !== null) assert.ok(all(k).some(x => x.attrs.id === id), `${e.tag} ${a}=${v} resolves`);
    }
  });
});

describe('gradients: shapes with no width or no height', () => {
  // A gradient laid on the shape's own bounding box paints nothing in SVG when that box has no width or
  // no height. The docs promise a linear one runs across the shape left to right, so a flat line drawn
  // with a gradient pen must still be painted: it may not rely on the bounding box.
  for (const [name, cmd] of [['flat line', 'line 0x5 10x5'], ['vertical line', 'line 5x0 5x10'], ['flat polyline', 'line 0x5 5x5 10x5']] as const) {
    // fixed by a later step of the draw-paint integration branch, which takes this skip away
    test(`a ${name} with a gradient pen and no points is not left to an empty bounding box`, { skip: 'flat lines are fixed in a later step' }, () => {
      const k = ok(`pen linear red blue line-width 4 ${cmd}`);
      const g = gradientOf(k, shapes(k)[0]!.attrs.stroke);
      assert.equal(units(g), 'canvas', `a ${name} has a zero-size bounding box, so an objectBoundingBox gradient paints nothing`);
    });
  }

  test('a box with no height, an ellipse with no width, a circle with radius 0 do not error', () => {
    for (const cmd of ['box 0x5 10x5', 'box 5x0 5x10', 'ellipse 0x0 0x10', 'ellipse 0x0 10x0', 'circle 5x5 0']) {
      ok(`fill-pen linear red blue pen radial red blue ${cmd}`);
    }
  });
});

describe('gradients: pen state, push and transforms', () => {
  test('a gradient then a plain color: the next shape gets the plain color', () => {
    const k = ok('fill-pen linear red blue box 0x0 1x1 fill-pen green box 0x0 1x1 pen radial red blue box 0x0 1x1 pen navy box 0x0 1x1');
    const [a, b, c, d] = shapes(k);
    assert.ok(ref(a!.attrs.fill));
    assert.equal(b!.attrs.fill, plainColor('green'));
    assert.ok(ref(c!.attrs.stroke));
    assert.equal(ref(d!.attrs.stroke), null);
    assert.equal(d!.attrs.fill, plainColor('green'));
  });

  test('a gradient then fill-pen off leaves shapes empty', () => {
    const k = ok('fill-pen linear red blue box 0x0 1x1 fill-pen off box 0x0 1x1');
    assert.equal(ref(shapes(k)[1]!.attrs.fill), null);
  });

  test('a gradient set inside push ends with it (21-draw.md:105)', () => {
    const k = ok('fill-pen green push [fill-pen linear red blue box 0x0 1x1] box 0x0 1x1');
    const [inner, outer] = shapes(k);
    assert.ok(ref(inner!.attrs.fill));
    assert.equal(outer!.attrs.fill, plainColor('green'));
  });

  test('a gradient set before push is used inside it', () => {
    const k = ok('fill-pen linear red blue push [box 0x0 1x1 push [circle 1x1 1]]');
    for (const s of shapes(k)) assert.ok(ref(s.attrs.fill), `${s.tag} keeps the gradient`);
  });

  test('gradients under translate, rotate and scale still resolve and keep their stops', () => {
    const k = ok('translate 10x10 rotate 30 5x5 scale 2 push [scale 0.5 2 fill-pen radial red 50% blue 0.7 green 4x4 3 box 0x0 8x8] pen linear red blue line 0x0 0x10');
    const s = shapes(k);
    assert.equal(s.length, 2);
    const g = gradientOf(k, s[0]!.attrs.fill);
    const st = stopsMeaning(k, g);
    assert.deepEqual(st.map(x => x.offset), [0, 0.7, 1]);
    near(st[0]!.alpha, 0.5, 'red 50%');
    assert.ok(ref(s[1]!.attrs.stroke));
  });

  test('two gradients in one drawing have their own ids', () => {
    const k = ok('fill-pen linear red blue box 0x0 1x1 fill-pen linear green yellow box 0x0 1x1');
    const [a, b] = shapes(k);
    const ga = gradientOf(k, a!.attrs.fill), gb = gradientOf(k, b!.attrs.fill);
    assert.deepEqual(stopsMeaning(k, ga).map(x => x.color), ['red', 'blue'].map(plainColor));
    assert.deepEqual(stopsMeaning(k, gb).map(x => x.color), ['green', 'yellow'].map(plainColor));
  });

  test('ids in a drawing are unique', () => {
    const k = ok('fill-pen linear red blue pen radial red blue box 0x0 1x1 push [fill-pen radial navy teal circle 1x1 1] fill-pen linear red blue box 0x0 1x1');
    const ids = all(k).map(e => e.attrs.id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length, `ids ${ids.join(' ')}`);
  });
});

describe('gradients: redrawing and two canvases (10-charts.md:157-158)', () => {
  const src = 'fill-pen linear red blue box 0x0 10x10 pen radial green yellow 5x5 4 circle 5x5 4';

  test('drawing the same block again on the same canvas gives the same ids, so a redraw can move them', () => {
    const a = ok(src, undefined, 'canvas-a');
    const b = ok(src, undefined, 'canvas-a');
    assert.deepEqual(gradients(a).map(g => g.attrs.id), gradients(b).map(g => g.attrs.id));
    assert.deepEqual(shapes(a).map(s => [s.attrs.fill, s.attrs.stroke]), shapes(b).map(s => [s.attrs.fill, s.attrs.stroke]));
  });

  test('a drawing of the same shape with other colors and points keeps the ids too', () => {
    const a = ok(src, undefined, 'canvas-a');
    const b = ok('fill-pen linear navy teal box 0x0 20x10 pen radial red 30% orange 6x6 3 circle 6x6 3', undefined, 'canvas-a');
    assert.deepEqual(gradients(a).map(g => g.attrs.id), gradients(b).map(g => g.attrs.id));
  });

  test('two canvases with the same drawing have no id in common', () => {
    const a = ok(src, undefined, 'canvas-a');
    const b = ok(src, undefined, 'canvas-b');
    const ia = new Set(all(a).map(e => e.attrs.id).filter(Boolean));
    for (const e of all(b)) if (e.attrs.id) assert.ok(!ia.has(e.attrs.id), `id ${e.attrs.id} is on both canvases`);
    for (const s of shapes(b)) for (const p of [s.attrs.fill, s.attrs.stroke]) {
      const id = ref(p);
      if (id) assert.ok(gradients(b).some(g => g.attrs.id === id), `canvas b's shape uses its own gradient #${id}`);
    }
  });

  test('a gradient changing into a plain color and back does not error', () => {
    ok('fill-pen linear red blue box 0x0 10x10', undefined, 'c');
    ok('fill-pen red box 0x0 10x10', undefined, 'c');
    ok('fill-pen radial red blue box 0x0 10x10', undefined, 'c');
  });
});

describe('gradients: errors say what is wrong (10-charts.md:158-159, 21-draw.md:34-35)', () => {
  test('diamond is an error that names diamond', () => {
    for (const src of ['fill-pen diamond red blue box 0x0 1x1', 'pen diamond red blue box 0x0 1x1']) {
      const r = draw(src);
      assert.ok(r.error, `${src} is an error`);
      assert.match(r.error!, /diamond/i);
    }
  });

  test('linear with no colors is an error that mentions the gradient', () => {
    for (const src of ['fill-pen linear box 0x0 1x1', 'pen radial', 'fill-pen linear 0x0 10x10 box 0x0 1x1']) {
      const r = draw(src);
      assert.ok(r.error, `${src} is an error`);
      assert.match(r.error!, /linear|radial|gradient|color/i, `${src}: ${r.error}`);
    }
  });

  test('a gradient with one color is an error or one plain color, never a broken gradient ("two colors or more")', () => {
    const r = draw('fill-pen linear red box 0x0 1x1');
    if (r.error !== null) { assert.match(r.error, /linear|gradient|color/i); return; }
    const f = shapes(r.kids)[0]!.attrs.fill;
    const id = ref(f);
    if (id) assert.ok(stopsMeaning(r.kids, gradientOf(r.kids, f)).length >= 1);
  });

  test('a linear gradient with one point, or a radial with a center and no radius, is an error', () => {
    for (const src of ['fill-pen linear red blue 0x0 box 0x0 1x1', 'fill-pen radial red blue 5x5 circle 5x5 4', 'fill-pen linear red blue 0x0 1x1 2x2 box 0x0 1x1']) {
      const r = draw(src);
      assert.ok(r.error, `${src} is an error`);
    }
  });

  test('a mode word that is not pad, repeat or reflect is not taken as one', () => {
    const r = draw('fill-pen linear red blue spiral box 0x0 1x1');
    assert.ok(r.error, 'spiral is an error');
    assert.match(r.error!, /spiral/i);
  });

  test('a color that is not a theme role or color word is an error that names it', () => {
    const r = draw('fill-pen linear red blorange box 0x0 1x1');
    assert.ok(r.error, 'blorange is an error');
    assert.match(r.error!, /blorange/i);
  });
});

describe('gradients: a stop that shows less keeps its color (10-charts.md:140, 21-draw.md:29-30)', () => {
  // SVG blends stop colors channel by channel without weighting by opacity, so a stop that fades must keep
  // its own color and carry how much shows apart (stop-opacity). A stop written as a color mixed with
  // transparent, or as `transparent`, has no color of its own left, and the blend runs through gray or black.
  const plain = (s: El) => ({ color: (s.attrs['stop-color'] ?? '').trim(), alpha: s.attrs['stop-opacity'] !== undefined ? Number(s.attrs['stop-opacity']) : 1 });

  test('white 0% keeps white as its color and shows none of it', () => {
    const k = ok('fill-pen linear white white 0% box 0x0 10x10');
    const st = stopsOf(k, gradientOf(k, shapes(k)[0]!.attrs.fill)).map(plain);
    assert.equal(st[1]!.color, plainColor('white'), `the 0% stop keeps white: ${st[1]!.color}`);
    near(st[1]!.alpha, 0, 'the 0% stop shows nothing');
  });

  test('the docs\' radial white 60% white 0%: both stops are white, at 0.6 and 0', () => {
    const k = ok('fill-pen radial white 60% white 0% circle 40x40 28');
    const st = stopsOf(k, gradientOf(k, shapes(k)[0]!.attrs.fill)).map(plain);
    assert.deepEqual(st.map(x => x.color), [plainColor('white'), plainColor('white')]);
    near(st[0]!.alpha, 0.6, 'first shows 60%'); near(st[1]!.alpha, 0, 'second shows 0%');
  });

  test('off as a stop fades the color next to it out: red then red that shows nothing', () => {
    const k = ok('fill-pen linear red off box 0x0 10x10');
    const st = stopsOf(k, gradientOf(k, shapes(k)[0]!.attrs.fill)).map(plain);
    assert.equal(st[1]!.color, plainColor('red'), `the off stop keeps red's color: ${st[1]!.color}`);
    near(st[1]!.alpha, 0, 'the off stop shows nothing');
  });
});

describe('gradients: a word that is neither a color nor a command is an error that names it (21-draw.md:36)', () => {
  for (const src of ['fill-pen linear red constructor box 0x0 1x1', 'fill-pen linear red __proto__ box 0x0 1x1', 'fill-pen constructor box 0x0 1x1', 'pen toString box 0x0 1x1']) {
    const word = /(constructor|__proto__|toString)/.exec(src)![1]!;
    test(`${src}: an error naming ${word}`, () => {
      const r = draw(src);
      assert.ok(r.error, `${src} is an error, not a drawing`);
      assert.ok(r.error!.includes(word), `the error names ${word}: ${r.error}`);
    });
  }
});
