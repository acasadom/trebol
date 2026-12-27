// The draw dialect with no paint add-on installed: gradients, shadow, clip and image are not part of it, its
// errors never name them, and every other command draws as it always did.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';

const draw = (src: string) => drawSvg(load(`[${src}]`).s.data[0]!);

/** The elements as compact text: tag[attr=value ...]{kids} "text". */
function show(els: El[]): string {
  return els.map(e => {
    const a = Object.entries(e.attrs).map(([k, v]) => `${k}=${v}`).join(' ');
    const kids = e.kids.length > 0 ? `{${show(e.kids)}}` : '';
    return `${e.tag}[${a}]${kids}${e.text !== undefined ? ` "${e.text}"` : ''}`;
  }).join(' ');
}

const line = 'stroke-width=1 stroke-linecap=butt stroke-linejoin=miter';

describe('without paint', () => {
  test('shadow, clip and image are unknown commands', () => {
    assert.equal(draw('shadow 0x4 8 0 black 20% box 0x0 10x10').error, 'draw: unknown command shadow');
    assert.equal(draw('shadow off').error, 'draw: unknown command shadow');
    assert.equal(draw('clip 0x0 10x10 [box 0x0 20x20]').error, 'draw: unknown command clip');
    assert.equal(draw('image %a.png 0x0 10x10').error, 'draw: unknown command image');
  });

  test('what comes before them is drawn, nothing after', () => {
    const r = draw('box 0x0 1x1 shadow 0x2 box 2x2 3x3');
    assert.equal(r.error, 'draw: unknown command shadow');
    assert.deepEqual(r.kids.map(e => e.tag), ['rect']);
  });

  test('linear and radial are no colors, and the error names no gradient', () => {
    for (const src of ['pen linear red blue', 'fill-pen linear red blue box 0x0 1x1', 'pen radial white sky 50x50 40']) {
      const cmd = src.split(' ')[0]!, kind = src.split(' ')[1]!;
      const e = draw(src).error!;
      assert.ok(e.startsWith(`draw: ${kind} is not a color; ${cmd} takes a role (`), e);
      assert.doesNotMatch(e, /gradient/i);
      assert.equal(e.split(kind).length, 2, `${kind} is named once: ${e}`);
      assert.doesNotMatch(e, kind === 'linear' ? /radial/ : /linear/);
    }
  });

  test('any other word that is no color, or no word, gives an error that names no gradient', () => {
    for (const src of ['pen splat', 'fill-pen splat', 'pen 255.0.0', 'pen', 'fill-pen 3', 'pen [a]', 'pen diamond red blue']) {
      const e = draw(src).error!;
      assert.match(e, /^draw: /, src);
      assert.doesNotMatch(e, /gradient|linear|radial/, `${src}: ${e}`);
    }
    assert.match(draw('pen splat').error!, /^draw: splat is not a color; pen takes a role \(primary .*\), a color \(red .*\)/);
  });

  test('colors, percents and off draw as before', () => {
    const r = draw('pen red 50% fill-pen primary circle 10x10 5 box 0x0 4x4 2');
    assert.equal(r.error, null);
    assert.equal(show(r.kids),
      `circle[cx=10 cy=10 r=5 fill=var(--tb-primary) stroke=color-mix(in oklch, var(--tb-c-red) 50%, transparent) ${line}] `
      + `rect[x=0 y=0 width=4 height=4 fill=var(--tb-primary) stroke=color-mix(in oklch, var(--tb-c-red) 50%, transparent) ${line} rx=2]`);
    assert.equal(show(draw('pen off fill-pen gold polygon 0x0 4x0 4x4').kids),
      `polygon[points=0,0 4,0 4,4 fill=var(--tb-c-gold) stroke=none ${line}]`);
  });

  test('text, transforms and push draw as before', () => {
    assert.equal(show(draw('font [size: 12 bold] text 1x2 "hi"').kids),
      'text[x=1 y=2 dominant-baseline=hanging fill=var(--tb-text) font-size=12 font-family=var(--tb-font) font-weight=bold] "hi"');
    assert.equal(show(draw('translate 5x5 push [rotate 45 10x10 line 0x0 10x10] scale 2 triangle 0x0 1x0 0x1').kids),
      `g[transform=translate(5 5)]{g[]{g[transform=rotate(45 10 10)]{polyline[points=0,0 10,10 fill=none stroke=var(--tb-text) ${line}]}} `
      + `g[transform=scale(2 2)]{polygon[points=0,0 1,0 0,1 fill=none stroke=var(--tb-text) ${line}]}}`);
  });

  test('arcs, curves, ellipses and line settings draw as before', () => {
    assert.equal(show(draw('arc 10x10 5x5 0 90 closed curve 0x0 5x5 10x0').kids),
      `path[d=M10,10 L15,10 A5,5 0 0 1 10,15 Z fill=none stroke=var(--tb-text) ${line}] `
      + `path[d=M0,0 Q5,5 10,0 fill=none stroke=var(--tb-text) ${line}]`);
    assert.equal(show(draw('ellipse 0x0 10x4 line-width 3 line-cap round line-join bevel line 0x0 5x5').kids),
      `ellipse[cx=5 cy=2 rx=5 ry=2 fill=none stroke=var(--tb-text) ${line}] `
      + 'polyline[points=0,0 5,5 fill=none stroke=var(--tb-text) stroke-width=3 stroke-linecap=round stroke-linejoin=bevel]');
  });

  test('a drawing with no paint has no defs', () => {
    const r = draw('fill-pen red box 0x0 10x10 circle 5x5 5');
    assert.equal(r.error, null);
    assert.ok(!r.kids.some(e => e.tag === 'defs'));
  });

  test('core errors are the same', () => {
    assert.equal(draw('box 0x0').error, 'draw: box is written box top-left bottom-right [corner-radius]');
    assert.equal(draw('splat 1').error, 'draw: unknown command splat');
    assert.equal(draw('star 50x50 40').error, 'draw: unknown command star');
  });
});
