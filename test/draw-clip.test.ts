// Clipping in the draw dialect (src/host/draw-clip.ts): which part of the canvas shapes show in, as plain elements.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El, type Spread } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import { times, rotated, translated, IDENTITY } from '../src/host/draw-matrix.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const draw = (src: string, spread?: Spread) => drawSvg(b(src), spread);

/** The elements as compact text: tag[attr=value ...]{kids}. */
function show(els: El[]): string {
  return els.map(e => {
    const a = Object.entries(e.attrs).filter(([k]) => !k.startsWith('stroke')).map(([k, v]) => `${k}=${v}`).join(' ');
    return `${e.tag}[${a}]${e.kids.length > 0 ? `{${show(e.kids)}}` : ''}`;
  }).join(' ');
}

describe('draw clip', () => {
  test('a clip keeps the shapes after it inside its box, in the canvas\'s space, spread when stretched', () => {
    const r = draw('pen off clip 10x10 30x20 box 0x0 40x40 circle 5x5 2', { x: 2, y: 1 });
    assert.equal(r.error, null);
    assert.equal(show(r.kids),
      'defs[]{clipPath[id=tb-draw-1]{rect[x=20 y=10 width=40 height=10]}} '
      + 'rect[x=0 y=0 width=80 height=40 fill=none clip-path=url(#tb-draw-1)] '
      + 'circle[cx=10 cy=5 r=2 fill=none clip-path=url(#tb-draw-1)]');
  });

  test('shapes before the clip are not clipped, and the corners may come in any order', () => {
    const r = draw('box 0x0 4x4 clip 30x20 10x10 box 0x0 4x4');
    assert.equal(r.kids[1]!.attrs['clip-path'], undefined);
    assert.equal(r.kids[2]!.attrs['clip-path'], 'url(#tb-draw-1)');
    assert.equal(show(r.kids[0]!.kids), 'clipPath[id=tb-draw-1]{rect[x=10 y=10 width=20 height=10]}');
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
    const replaced = draw('clip 0x0 10x10 clip 20x20 30x30 replace box 0x0 1x1');
    assert.equal(show(replaced.kids[0]!.kids), 'clipPath[id=tb-draw-1]{rect[x=20 y=20 width=10 height=10]}');
    const joined = draw('clip 0x0 10x10 clip 20x20 30x30 union box 0x0 1x1');
    assert.equal(show(joined.kids[0]!.kids),
      'clipPath[id=tb-draw-1]{rect[x=0 y=0 width=10 height=10] rect[x=20 y=20 width=10 height=10]}');
    const both = draw('clip 0x0 10x10 clip 5x5 30x30 intersect box 0x0 1x1');
    assert.equal(show(both.kids[0]!.kids),
      'clipPath[id=tb-draw-2]{rect[x=0 y=0 width=10 height=10]} '
      + 'clipPath[id=tb-draw-1]{rect[x=5 y=5 width=25 height=25 clip-path=url(#tb-draw-2)]}');
    assert.equal(both.kids[1]!.attrs['clip-path'], 'url(#tb-draw-1)');
  });

  test('exclude takes the box away and xor keeps what only one has, still with clipPaths: all but a box is a path', () => {
    const r = draw('clip 0x0 10x10 clip 5x0 10x10 exclude box 0x0 1x1');
    assert.equal(show(r.kids[0]!.kids),
      'clipPath[id=tb-draw-2]{rect[x=0 y=0 width=10 height=10]} '
      + 'clipPath[id=tb-draw-1]{path[d=M-1000000,-1000000 H2000000 V2000000 H-1000000 Z M5,0 h5 v10 h-5 Z clip-rule=evenodd clip-path=url(#tb-draw-2)]}');
    assert.equal(r.kids[1]!.attrs['clip-path'], 'url(#tb-draw-1)');
    assert.equal(r.kids[1]!.attrs['mask'], undefined);
    const xor = draw('clip 0x0 10x10 clip 5x0 15x10 xor box 0x0 1x1');
    const used = xor.kids[0]!.kids.find(e => `url(#${e.attrs['id']})` === xor.kids[1]!.attrs['clip-path'])!;
    assert.deepEqual(used.kids.map(k => k.tag), ['path', 'path']);
  });

  test('with no clip before, exclude keeps all but the box, and union keeps everything', () => {
    const r = draw('clip 0x0 10x10 exclude box 0x0 1x1');
    assert.match(show(r.kids[0]!.kids), /^clipPath\[id=tb-draw-1\]\{path\[d=M-1000000,-1000000 H2000000 V2000000 H-1000000 Z M0,0 h10 v10 h-10 Z clip-rule=evenodd\]\}$/);
    const all = draw('clip 0x0 10x10 union box 0x0 1x1');
    assert.equal(all.kids.length, 1);
    assert.equal(all.kids[0]!.attrs['clip-path'], undefined);
  });

  test('a clip stays where it was put when a transform comes after it', () => {
    const r = draw('clip 0x0 10x10 translate 5x0 box 0x0 1x1');
    // the box is drawn 5 to the right: its clip is 5 to the left of it
    assert.equal(show(r.kids[0]!.kids), 'clipPath[id=tb-draw-1]{rect[x=0 y=0 width=10 height=10 transform=matrix(1 0 0 1 -5 0)]}');
    const inside = draw('translate 5x0 clip 0x0 10x10 box 0x0 1x1');
    assert.equal(show(inside.kids[0]!.kids), 'clipPath[id=tb-draw-1]{rect[x=0 y=0 width=10 height=10]}');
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
  });

  test('a moving clip tweens: the box between where it was and where it goes', () => {
    const t = tweenTo(b('clip 0x0 10x10 box 0x0 20x20'), drawSvg(b('clip 0x0 10x10 box 0x0 20x20')).kids, b('clip 10x0 20x10 box 0x0 20x20'), { x: 1, y: 1 }, 'tb-draw');
    assert.ok(t !== null);
    assert.equal(tweenAt(t, 0.5).els[0]!.kids[0]!.kids[0]!.attrs['x'], '5');
  });
});
