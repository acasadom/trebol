// Images in the draw dialect (src/host/draw-image.ts): a picture from a file or an address, placed, stretched,
// cut and shown in part, as plain elements.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, context, intern, bindSeries, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El, type Spread } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const draw = (src: string, spread?: Spread) => drawSvg(b(src), spread);

/** The elements as compact text: tag[attr=value ...]{kids}. */
function show(els: El[]): string {
  return els.map(e => {
    const a = Object.entries(e.attrs).map(([k, v]) => `${k}=${v}`).join(' ');
    return `${e.tag}[${a}]${e.kids.length > 0 ? `{${show(e.kids)}}` : ''}`;
  }).join(' ');
}

describe('draw image', () => {
  test('a file at the top-left corner of the canvas, its own size', () => {
    const r = draw('image %pics/logo.png');
    assert.equal(r.error, null);
    assert.equal(show(r.kids), 'image[href=pics/logo.png x=0 y=0]');
  });

  test('an address at a point, its own size; spread when stretched', () => {
    const r = draw('image https://example.com/a.png 10x20', { x: 2, y: 1 });
    assert.equal(show(r.kids), 'image[href=https://example.com/a.png x=20 y=20]');
  });

  test('two corners stretch it to fill the box, in any order', () => {
    const r = draw('image %a.png 50x40 10x0');
    assert.equal(show(r.kids), 'image[href=a.png x=10 y=0 width=40 height=40 preserveAspectRatio=none]');
  });

  test('crop shows only a part of the picture, at its size or stretched to the box', () => {
    assert.equal(show(draw('image %a.png 5x5 crop 10x20 30x40').kids),
      'svg[x=5 y=5 width=30 height=40 viewBox=10 20 30 40 preserveAspectRatio=none overflow=hidden]{image[href=a.png]}');
    assert.equal(show(draw('image %a.png 0x0 60x80 crop 10x20 30x40').kids),
      'svg[x=0 y=0 width=60 height=80 viewBox=10 20 30 40 preserveAspectRatio=none overflow=hidden]{image[href=a.png]}');
  });

  test('a percent shows that much of it', () => {
    assert.equal(show(draw('image %a.png 0x0 50%').kids), 'image[href=a.png x=0 y=0 opacity=0.5]');
  });

  test('a word set to a file or an address draws what it is set to', () => {
    const blk = b('image pic 1x1');
    bindSeries(blk.s, context([intern('pic')], [load('%faces/ana.jpg').s.data[0]!]));
    assert.equal(show(drawSvg(blk).kids), 'image[href=faces/ana.jpg x=1 y=1]');
  });

  test('shadows, clips and a name reach the image', () => {
    const r = draw('shadow 2x2 clip 0x0 10x10 logo: image %a.png 0x0 20x20');
    const img = r.kids.find(e => e.tag === 'image')!;
    assert.match(String(img.attrs['filter']), /^url\(#tb-draw-\d+\)$/);
    assert.match(String(img.attrs['clip-path']), /^url\(#tb-draw-\d+\)$/);
    assert.equal(img.attrs['data-shape'], 'logo');
    const cut = draw('shadow 2x2 image %a.png 0x0 crop 0x0 5x5').kids.find(e => e.tag === 'g')!;
    assert.match(String(cut.attrs['filter']), /^url\(#tb-draw-\d+\)$/);
    assert.equal(cut.kids[0]!.tag, 'svg');
  });

  test('what it cannot take says how it is written, and why', () => {
    assert.match(draw('image "a.png"').error!, /image is written image file \| url \| word/);
    const blk = b('image nothing');
    bindSeries(blk.s, context([intern('nothing')], [load('5').s.data[0]!]));
    assert.match(drawSvg(blk).error!, /nothing is not set to a file or a url/);
    assert.match(draw('image %a.png 0x0 10x10 20x20').error!, /one or two points: a picture cannot be skewed/);
    assert.match(draw('image %a.png 0x0 255.255.255').error!, /no key color/);
    assert.match(draw('image %a.png crop 10x10').error!, /crop offset size/);
    assert.match(draw('image %a.png crop 0x0 0x10').error!, /crop takes a size bigger than 0x0/);
    assert.match(draw('image %a.png crop 0x0 10x-5').error!, /crop takes a size bigger than 0x0/);
  });

  test('a picture that moves glides there; a new file shows at once', () => {
    const from = b('image %a.png 0x0 10x10');
    const t = tweenTo(from, drawSvg(from).kids, b('image %a.png 20x20 40x40'), { x: 1, y: 1 });
    assert.notEqual(t, null);
    const mid = tweenAt(t!, 0.5).els[0]!;
    assert.equal(mid.attrs['x'], '10');
    assert.equal(mid.attrs['width'], '15');
    const other = tweenTo(from, drawSvg(from).kids, b('image %b.png 0x0 10x10'), { x: 1, y: 1 });
    assert.equal(other === null ? 'b.png' : tweenAt(other, 0.1).els[0]!.attrs['href'], 'b.png');
  });

  test('another part of a strip shows at once while the corners move', () => {
    const from = b('image %icons.png 10x10 crop 0x0 32x32');
    const to = b('image %icons.png 20x10 crop 32x0 64x32');
    const t = tweenTo(from, drawSvg(from).kids, to, { x: 1, y: 1 });
    assert.notEqual(t, null);
    const mid = tweenAt(t!, 0.5).els[0]!;
    assert.equal(mid.attrs['viewBox'], '32 0 64 32');
    assert.equal(mid.attrs['width'], '64');
    assert.equal(mid.attrs['x'], '15');
  });

  test('a file with a hash or a space in its name asks for that file; a url is used as written', () => {
    assert.equal(drawSvg(b('image %"pics/a b#1.png" 0x0 10x10')).kids[0]!.attrs['href'], 'pics/a%20b%231.png');
    assert.equal(drawSvg(b('image http://example.com/a.png?s=2 0x0 10x10')).kids[0]!.attrs['href'], 'http://example.com/a.png?s=2');
  });
});
