// Paint in the draw dialect (src/host/draw-paint.ts): gradients, as plain elements,
// and how a gradient moves when its drawing changes into one of the same shape.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El, type Spread } from '../src/host/draw.ts';
import { tweenTo, tweenAt, blendColors } from '../src/host/draw-tween.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const draw = (src: string, spread?: Spread, ids?: string) => drawSvg(b(src), spread, ids);

/** The elements as compact text: tag[attr=value ...]{kids}. */
function show(els: El[]): string {
  return els.map(e => {
    const a = Object.entries(e.attrs).map(([k, v]) => `${k}=${v}`).join(' ');
    return `${e.tag}[${a}]${e.kids.length > 0 ? `{${show(e.kids)}}` : ''}`;
  }).join(' ');
}

const STROKE = 'stroke-width=1 stroke-linecap=butt stroke-linejoin=miter';

describe('draw gradients', () => {
  test('a linear gradient with no points runs across the shape, its colors spread evenly', () => {
    const r = draw('pen off fill-pen linear red blue green box 0x0 10x10');
    assert.equal(r.error, null);
    assert.equal(show(r.kids),
      'defs[]{linearGradient[id=tb-draw-1]{stop[offset=0 stop-color=var(--tb-c-red) stop-opacity=1] '
      + 'stop[offset=0.5 stop-color=var(--tb-c-blue) stop-opacity=1] stop[offset=1 stop-color=var(--tb-c-green) stop-opacity=1]}} '
      + `rect[x=0 y=0 width=10 height=10 fill=url(#tb-draw-1) stroke=none ${STROKE}]`);
  });

  test('offsets given are kept; the ones left out fall evenly between them', () => {
    const stops = (src: string): string[] => draw(src).kids[0]!.kids[0]!.kids.map(s => s.attrs['offset']!);
    assert.deepEqual(stops('fill-pen linear red 0.2 green blue box 0x0 1x1'), ['0.2', '0.6', '1']);
    assert.deepEqual(stops('fill-pen linear red green blue 0.5 white box 0x0 1x1'), ['0', '0.25', '0.5', '1']);
    assert.deepEqual(stops('fill-pen linear red 0.1 blue 0.9 box 0x0 1x1'), ['0.1', '0.9']);
  });

  test('a percent after a stop\'s color shows that much of it', () => {
    const r = draw('fill-pen linear primary 40% off box 0x0 1x1');
    assert.equal(show(r.kids[0]!.kids[0]!.kids),
      'stop[offset=0 stop-color=var(--tb-primary) stop-opacity=0.4] stop[offset=1 stop-color=var(--tb-primary) stop-opacity=0]');
  });

  test('with points it runs between them in the canvas\'s space, spread when stretched, and may repeat or reflect', () => {
    const r = draw('fill-pen linear red blue 10x0 20x5 reflect box 0x0 40x10', { x: 2, y: 1 });
    assert.equal(show([r.kids[0]!.kids[0]!].map(g => ({ ...g, kids: [] }))),
      'linearGradient[id=tb-draw-1 gradientUnits=userSpaceOnUse x1=20 y1=0 x2=40 y2=5 spreadMethod=reflect]');
    assert.equal(draw('fill-pen linear red blue repeat box 0x0 1x1').kids[0]!.kids[0]!.attrs['spreadMethod'], 'repeat');
    assert.equal(draw('fill-pen linear red blue pad box 0x0 1x1').kids[0]!.kids[0]!.attrs['spreadMethod'], undefined);
  });

  test('a radial gradient spreads from the middle of the shape, or from a center with a radius and a focal point', () => {
    const plain = draw('fill-pen radial white black circle 5x5 5').kids[0]!.kids[0]!;
    assert.equal(plain.tag, 'radialGradient');
    assert.deepEqual(Object.keys(plain.attrs), ['id']);
    const placed = draw('fill-pen radial white black 50x50 30 40x40 circle 50x50 30', { x: 2, y: 1 }).kids[0]!.kids[0]!;
    assert.deepEqual(placed.attrs, { id: 'tb-draw-1', gradientUnits: 'userSpaceOnUse', cx: '100', cy: '50', r: '30', fx: '80', fy: '40' });
  });

  test('a gradient pen draws lines and text; each gradient has its own id, from the one the canvas gives', () => {
    const r = draw('pen linear red blue line 0x0 10x0 fill-pen radial red blue text 0x0 "a" pen linear blue red text 0x0 "b"', undefined, 'c3');
    // the flat line gets its own copy (c3-2): a gradient across a box with no height paints nothing
    assert.deepEqual(r.kids[0]!.kids.map(g => g.attrs['id']), ['c3-1', 'c3-2', 'c3-3', 'c3-4']);
    assert.equal(r.kids[1]!.attrs['stroke'], 'url(#c3-2)');
    assert.equal(r.kids[2]!.attrs['fill'], 'url(#c3-1)');
    assert.equal(r.kids[3]!.attrs['fill'], 'url(#c3-4)');
  });

  test('a straight flat or upright line gets the gradient across its own box, as thick as the line', () => {
    const flat = draw('pen linear red blue line-width 4 line 0x10 10x10 line 0x10 10x10').kids;
    const copy = flat[0]!.kids[1]!;
    assert.equal(copy.tag, 'linearGradient');
    assert.deepEqual([copy.attrs['gradientUnits'], copy.attrs['x1'], copy.attrs['x2'], copy.attrs['y1'], copy.attrs['y2']], ['userSpaceOnUse', '0', '10', '8', '8']);
    assert.equal(copy.kids.length, 2);
    // the same line again shares the copy
    assert.equal(flat[2]!.attrs['stroke'], flat[1]!.attrs['stroke']);
    const up = draw('pen radial red blue line 5x0 5x20').kids[0]!.kids[1]!;
    assert.deepEqual([up.attrs['cx'], up.attrs['cy'], up.attrs['r']], ['5', '10', '10']);
    // a sloped line or a curve with a box: a copy across the box the browser measures, the same attributes
    const sloped = draw('pen linear red blue line 0x0 10x10 curve 0x0 5x9 10x0');
    const across = sloped.kids[0]!.kids[1]!;
    assert.deepEqual([across.attrs['gradientUnits'], across.attrs['x1'], across.attrs['x2'], across.attrs['y1'], across.attrs['y2']], ['objectBoundingBox', '0', '1', '0', '0']);
    assert.deepEqual(Object.keys(across.attrs), Object.keys(copy.attrs));
    assert.equal(sloped.kids[2]!.attrs['stroke'], sloped.kids[1]!.attrs['stroke']);
    const round = draw('pen radial red blue line 0x0 10x10').kids[0]!.kids[1]!;
    assert.deepEqual([round.attrs['cx'], round.attrs['cy'], round.attrs['r']], ['0.5', '0.5', '0.5']);
    // a gradient between points: as given
    assert.equal(draw('pen linear red blue 0x0 10x0 line 0x0 10x0').kids[1]!.attrs['stroke'], 'url(#tb-draw-1)');
    assert.equal(draw('pen linear red blue curve 0x0 5x0 10x0').kids[1]!.attrs['stroke'], 'url(#tb-draw-2)');
  });

  test('text after a gradient is the command when a point and a string follow it, else a color', () => {
    const cmd = draw('fill-pen linear red blue text 0x0 "a"');
    assert.equal(cmd.kids[0]!.kids[0]!.kids.length, 2);
    assert.equal(cmd.kids[1]!.tag, 'text');
    assert.equal(draw('fill-pen linear red text 0x0 9x0 box 0x0 1x1').kids[0]!.kids[0]!.kids.length, 2);
    assert.equal(draw('fill-pen linear red blue text box 0x0 1x1').kids[0]!.kids[0]!.kids.length, 3);
  });

  test('a gradient inside push is the drawing\'s, in the one defs', () => {
    const r = draw('push [fill-pen linear red blue box 0x0 1x1] box 0x0 1x1');
    assert.equal(r.kids[0]!.tag, 'defs');
    assert.equal(r.kids[1]!.kids[0]!.attrs['fill'], 'url(#tb-draw-1)');
    assert.equal(r.kids[2]!.attrs['fill'], 'none');
  });

  test('what is wrong says how to write it', () => {
    assert.match(draw('fill-pen linear red box 0x0 1x1').error ?? '', /two colors or more/);
    assert.match(draw('fill-pen diamond red blue box 0x0 1x1').error ?? '', /no diamond.*linear or radial/);
    assert.match(draw('fill-pen linear red blue 0x0 box 0x0 1x1').error ?? '', /linear .*start end/);
    assert.match(draw('fill-pen radial red blue 0x0 box 0x0 1x1').error ?? '', /radial .*center radius/);
  });

  test('a gradient that changes moves: its offsets between, its colors blended', () => {
    const was = b('fill-pen linear red 0 blue 0.2 box 0x0 10x10');
    const t = tweenTo(was, drawSvg(was).kids, b('fill-pen linear green 0 blue 0.6 box 0x0 10x10'), { x: 1, y: 1 });
    assert.notEqual(t, null);
    const stops = tweenAt(t!, 0.5).els[0]!.kids[0]!.kids;
    assert.equal(stops[1]!.attrs['offset'], '0.4');
    assert.equal(stops[0]!.attrs['stop-color'], 'color-mix(in oklch, var(--tb-c-green) 50%, var(--tb-c-red))');
  });

  test('a gradient line that turns from flat to sloped moves, as any line does', () => {
    const was = b('pen linear red blue line 0x10 10x10');
    const t = tweenTo(was, drawSvg(was).kids, b('pen linear red blue line 0x0 10x10'), { x: 1, y: 1 });
    assert.notEqual(t, null);
    const box = b('pen linear red blue box 0x10 10x10');
    assert.notEqual(tweenTo(box, drawSvg(box).kids, b('pen linear red blue box 0x0 10x10'), { x: 1, y: 1 }), null);
  });

  test('a box or an ellipse with no height or no width still has a pen line to draw', () => {
    const r = draw('box 0x10 100x10 ellipse 0x0 0x20 circle 5x5 4 0').kids;
    assert.deepEqual([r[0]!.attrs['width'], r[0]!.attrs['height']], ['100', '0.01']);
    assert.deepEqual([r[1]!.attrs['rx'], r[1]!.attrs['ry']], ['0.01', '10']);
    assert.equal(r[2]!.attrs['ry'], '0.01');
  });

  test('a fill that turns from a gradient to a color swaps halfway, since the two do not blend', () => {
    const el = (fill: string): El[] => [{ tag: 'rect', attrs: { fill }, kids: [] }];
    assert.equal(blendColors(el('x'), el('url(#a-1)'), el('var(--tb-c-red)'), 0.4)[0]!.attrs['fill'], 'url(#a-1)');
    assert.equal(blendColors(el('x'), el('url(#a-1)'), el('var(--tb-c-red)'), 0.6)[0]!.attrs['fill'], 'var(--tb-c-red)');
  });
});

describe('draw shadows', () => {
  const filters = (els: El[]): El[] => els[0]?.tag === 'defs' ? els[0].kids.filter(e => e.tag === 'filter') : [];
  const prims = (f: El): string => f.kids.map(k => k.tag).join(' ');

  test('a shadow falls under every shape after it, by an offset, blurred and grown, in the color given', () => {
    const r = draw('shadow 2x3 4 1 navy 50% box 0x0 10x10 circle 5x5 2');
    assert.equal(r.error, null);
    const [f] = filters(r.kids);
    assert.equal(f!.attrs['id'], 'tb-draw-1');
    assert.equal(prims(f!), 'feMorphology feGaussianBlur feOffset feFlood feComposite feMerge');
    const at = (tag: string) => f!.kids.find(k => k.tag === tag)!.attrs;
    assert.equal(at('feMorphology')['operator'], 'dilate');
    assert.equal(at('feMorphology')['radius'], '1');
    assert.equal(at('feGaussianBlur')['stdDeviation'], '2.13');
    assert.deepEqual([at('feOffset')['dx'], at('feOffset')['dy']], ['2', '3']);
    assert.equal(at('feFlood')['flood-color'], 'var(--tb-c-navy)');
    assert.equal(at('feFlood')['flood-opacity'], '0.5');
    // the shadow under, the shape over it
    assert.deepEqual(f!.kids.at(-1)!.kids.map(k => k.attrs['in']), ['s1', 'SourceGraphic']);
    assert.equal(r.kids[1]!.attrs['filter'], 'url(#tb-draw-1)');
    assert.equal(r.kids[2]!.attrs['filter'], 'url(#tb-draw-1)');
  });

  test('with no color it is black, a third of it showing; a negative grow shrinks it', () => {
    const f = filters(draw('shadow 0x2 4 -2 box 0x0 10x10').kids)[0]!;
    const flood = f.kids.find(k => k.tag === 'feFlood')!.attrs;
    assert.deepEqual([flood['flood-color'], flood['flood-opacity']], ['var(--tb-c-black)', '0.3333']);
    assert.deepEqual(f.kids[0]!.attrs, { in: 'SourceAlpha', operator: 'erode', radius: '2', result: 'm1' });
  });

  test('a spread past 470 either way counts as 470, as the blur does, so a shadow never takes seconds to paint', () => {
    const radius = (src: string) => filters(draw(src).kids)[0]!.kids.find(k => k.tag === 'feMorphology')!.attrs;
    assert.deepEqual([radius('shadow 1x1 4 1000000 box 0x0 10x10')['radius'], radius('shadow 1x1 4 1000000 box 0x0 10x10')['operator']], ['470', 'dilate']);
    assert.deepEqual([radius('shadow 1x1 4 -1e6 box 0x0 10x10')['radius'], radius('shadow 1x1 4 -1e6 box 0x0 10x10')['operator']], ['470', 'erode']);
    assert.equal(radius('shadow 1x1 4 470 box 0x0 10x10')['radius'], '470');
  });

  test('shadows add up, the first on top; shadow off takes them away; push keeps its own', () => {
    const r = draw('shadow 0x1 shadow 0x8 8 box 0x0 1x1 push [shadow off box 0x0 1x1] box 0x0 1x1 shadow off text 0x0 "a"');
    const fs = filters(r.kids);
    assert.equal(fs.length, 1);
    assert.deepEqual(fs[0]!.kids.at(-1)!.kids.map(k => k.attrs['in']), ['s2', 's1', 'SourceGraphic']);
    assert.equal(r.kids[1]!.attrs['filter'], 'url(#tb-draw-1)');
    assert.equal(r.kids[2]!.kids[0]!.attrs['filter'], undefined);
    assert.equal(r.kids[3]!.attrs['filter'], 'url(#tb-draw-1)');
    assert.equal(r.kids[4]!.attrs['filter'], undefined);
  });

  test('an inset shadow falls inside the shape, over it', () => {
    const f = filters(draw('shadow 0x2 3 primary inset box 0x0 10x10').kids)[0]!;
    assert.equal(prims(f), 'feFlood feComposite feMorphology feGaussianBlur feOffset feFlood feComposite feComposite feMerge');
    assert.deepEqual(f.kids.at(-1)!.kids.map(k => k.attrs['in']), ['SourceGraphic', 's1']);
  });

  test('a shadow and a gradient each get their own id', () => {
    const r = draw('fill-pen linear red blue shadow 1x1 box 0x0 1x1');
    assert.deepEqual(r.kids[0]!.kids.map(k => `${k.tag}#${k.attrs['id']}`), ['linearGradient#tb-draw-1', 'filter#tb-draw-2']);
  });

  test('what is wrong says how to write it', () => {
    assert.match(draw('shadow box 0x0 1x1').error ?? '', /shadow is written shadow offset \[blur\] \[spread\] \[color \[percent\]\] \[inset\], or shadow off/);
  });

  test('a shadow that changes moves: its offset and blur between, its color blended', () => {
    const was = b('shadow 0x2 4 black box 0x0 10x10');
    const t = tweenTo(was, drawSvg(was).kids, b('shadow 0x10 20 navy box 0x0 10x10'), { x: 1, y: 1 });
    assert.notEqual(t, null);
    const f = tweenAt(t!, 0.5).els[0]!.kids[0]!;
    assert.equal(f.kids.find(k => k.tag === 'feOffset')!.attrs['dy'], '6');
    assert.equal(f.kids.find(k => k.tag === 'feFlood')!.attrs['flood-color'], 'color-mix(in oklch, var(--tb-c-navy) 50%, var(--tb-c-black))');
  });
});

describe('draw paint: fading from off and room under transforms', () => {
  test('a gradient color that was off fades in, its own color all the way, how much shows on its way', () => {
    const was = b('fill-pen linear red off box 0x0 10x10');
    const t = tweenTo(was, drawSvg(was).kids, b('fill-pen linear red blue box 0x0 10x10'), { x: 1, y: 1 });
    assert.notEqual(t, null);
    const stop = tweenAt(t!, 0.5).els[0]!.kids[0]!.kids[1]!.attrs;
    assert.deepEqual([stop['stop-color'], stop['stop-opacity']], ['var(--tb-c-blue)', '0.5']);
  });

  test('a shadow fading out to off keeps its color', () => {
    const was = b('shadow 0x4 0 0 red box 0x0 10x10');
    const t = tweenTo(was, drawSvg(was).kids, b('shadow 0x4 0 0 off box 0x0 10x10'), { x: 1, y: 1 });
    const flood = tweenAt(t!, 0.25).els[0]!.kids[0]!.kids.find(k => k.tag === 'feFlood' && k.attrs['flood-color'] !== 'black')!.attrs;
    assert.deepEqual([flood['flood-color'], flood['flood-opacity']], ['var(--tb-c-red)', '0.75']);
  });

  test('with the canvas size known, a shadow has room across the canvas as seen from a moved or scaled space', () => {
    const room = (src: string) => draw(src, { x: 1, y: 1, view: [100, 50] }).kids[0]!.kids[0]!.attrs;
    const plain = room('shadow 0x2 box 0x0 10x10');
    assert.deepEqual([plain['x'], plain['y'], plain['width'], plain['height']], ['-100', '-50', '300', '150']);
    const moved = room('translate 300x300 shadow 0x2 box -290x-290 -250x-250');
    assert.deepEqual([moved['x'], moved['y']], ['-400', '-350']);
    const small = room('scale 0.25 shadow 0x2 box 0x0 240x240');
    assert.deepEqual([small['x'], small['width']], ['-400', '1200']);
  });
});

describe('draw shadows: filters by where they come from', () => {
  const moves = (from: string, to: string): boolean => {
    const was = b(from);
    const t = tweenTo(was, drawSvg(was, { x: 1, y: 1, view: [100, 100] }).kids, b(to), { x: 1, y: 1, view: [100, 100] });
    return t !== null && [0.25, 0.5, 0.75].every(p => tweenAt(t, p).els !== t.toEls);
  };

  test('a drawing whose shadows change moves however their values meet or part', () => {
    assert.ok(moves('shadow 0x4 box 0x0 9x9 shadow 0x4 box 0x0 9x9', 'shadow 0x4 box 0x0 9x9 shadow 0x8 box 0x0 9x9'));
    assert.ok(moves('push [shadow 0x4 box 0x0 9x9] push [shadow 0x4 box 0x0 9x9]', 'push [shadow 0x4 box 0x0 9x9] push [shadow 0x9 box 0x0 9x9]'));
    assert.ok(moves('push [translate 0x0 shadow 0x4 box 0x0 9x9] push [translate 0x0 shadow 0x4 box 0x0 9x9]',
      'push [translate 0x0 shadow 0x4 box 0x0 9x9] push [translate 50x0 shadow 0x4 box 0x0 9x9]'));
    // two shadows that cross: halfway they say the same
    assert.ok(moves('shadow 0x2 box 0x0 9x9 shadow 0x6 box 0x0 9x9', 'shadow 0x6 box 0x0 9x9 shadow 0x2 box 0x0 9x9'));
  });

  test('shapes under one shadow command share its filter, push and transforms after it included', () => {
    const r = draw('shadow 0x4 box 0x0 1x1 push [box 0x0 1x1] box 0x0 1x1');
    assert.equal(r.kids[0]!.kids.length, 1);
  });
});
