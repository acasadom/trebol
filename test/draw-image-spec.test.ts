// The draw dialect's image command, tested from what the documentation promises (docs/reference/draw.md
// "image", docs/ui/10-charts.md "Pictures in a drawing"), on the SVG elements drawSvg returns, read as a
// renderer reads them: where the picture shows, how much of it, through transforms, clips and shadows.
// What the picture itself looks like (its own size, which part crop cuts) is tested in the browser
// (test/browser/draw-image-spec.browser.ts), where the file is loaded.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { makeRuntime, doSource, form, errorField, type Cell } from '../src/core/index.ts';
import { drawSvg } from '../src/host/draw.ts';
import { tweenTo, tweenAt } from '../src/host/draw-tween.ts';
import { times, inverse, IDENTITY, type Matrix } from '../src/host/draw-matrix.ts';
import { all, apply, block, clipsLet, draw, inBox, parseTransform, path, valid, ref, type El, type Pt, type Spread } from './draw-clip-helpers.ts';
import { castOf, casts, filterOf } from './draw-shadow-helpers.ts';
import '../src/host/paint-builtin.ts';

// ---------- reading a picture out of the SVG ----------

/** The image elements of a drawing (the picture itself, wherever it is nested). */
const images = (els: El[]): El[] => all(els).filter(e => e.tag === 'image');

/**
 * The element that bounds where a picture shows: a nested svg viewport around it (a cut part) when there is
 * one, else the image itself.
 */
function frameOf(els: El[], img: El): El {
  const chain = path(els, img) ?? [];
  for (let i = chain.length - 1; i >= 0; i--) if (chain[i]!.tag === 'svg') return chain[i]!;
  return img;
}

/** The box of a picture's frame in its own user space; null when it has no size of its own written (own size). */
function boxOf(f: El): { x: number; y: number; w: number; h: number } | null {
  const a = f.attrs;
  if (a.width === undefined || a.height === undefined) return null;
  const n = (v: string | undefined) => Number(v ?? 0);
  return { x: n(a.x), y: n(a.y), w: n(a.width), h: n(a.height) };
}

/** The transforms from the drawing (root space) down to an element's own user space. */
function matrixTo(els: El[], e: El): Matrix {
  return [...(path(els, e) ?? []), e].reduce<Matrix>((m, x) => times(m, parseTransform(x.attrs.transform)), IDENTITY);
}

function back(m: Matrix, p: Pt): Pt | null {
  const d = m[0] * m[3] - m[1] * m[2];
  return Math.abs(d) < 1e-300 ? null : apply(inverse(m), p);
}

/** Whether a picture shows at a point of the drawing: inside its frame's box and let through by every clip. */
function picShows(els: El[], img: El, p: Pt): boolean {
  const f = frameOf(els, img);
  const b = boxOf(f);
  assert.ok(b, `a picture with a box: ${JSON.stringify(f.attrs)}`);
  if (!(b.w > 0 && b.h > 0)) return false;
  const q = back(matrixTo(els, f), p);
  if (!q) return false;
  if (!(q[0] >= b.x && q[0] <= b.x + b.w && q[1] >= b.y && q[1] <= b.y + b.h)) return false;
  return clipsLet(els, f, p);
}

/** How much of a picture shows (its opacity and that of every group around it). */
function opacityOf(els: El[], img: El): number {
  return [...(path(els, img) ?? []), img].reduce((o, e) => o * (e.attrs.opacity !== undefined ? Number(e.attrs.opacity) : 1), 1);
}

/** Where a picture's top-left corner lands on the drawing. */
function cornerOf(els: El[], img: El): Pt {
  const f = frameOf(els, img);
  const n = (v: string | undefined) => Number(v ?? 0);
  return apply(matrixTo(els, f), [n(f.attrs.x), n(f.attrs.y)]);
}

const hrefOf = (img: El) => img.attrs.href ?? img.attrs['xlink:href'] ?? '';

function ok(src: string | Cell, spread?: Spread, ids?: string): El[] {
  const r = typeof src === 'string' ? draw(src, spread, ids) : drawSvg(src, spread, ids);
  assert.equal(r.error, null, `${String(src)} draws without an error: ${r.error}`);
  valid(r.kids, String(src));
  return r.kids;
}
function err(src: string | Cell): string {
  const r = typeof src === 'string' ? draw(src) : drawSvg(src);
  assert.ok(r.error, `${typeof src === 'string' ? src : 'the drawing'} is an error`);
  return r.error!;
}
function onePic(els: El[]): El {
  const i = images(els);
  assert.equal(i.length, 1, `one picture drawn: ${i.length}`);
  return i[0]!;
}

/** Checks where a picture shows on a grid of points (half-unit offsets, off every whole-unit edge). */
function region(src: string | El[], want: (p: Pt) => boolean, opts: { from?: Pt; to?: Pt; step?: number; spread?: Spread; pic?: number } = {}): void {
  const els = typeof src === 'string' ? ok(src, opts.spread) : src;
  const what = typeof src === 'string' ? src : 'drawing';
  const img = images(els)[opts.pic ?? 0];
  assert.ok(img, `${what}: draws a picture`);
  const [x0, y0] = opts.from ?? [0, 0], [x1, y1] = opts.to ?? [100, 100], step = opts.step ?? 5;
  const bad: string[] = [];
  for (let x = x0 + step / 2 - 0.25; x < x1; x += step) for (let y = y0 + step / 2 - 0.25; y < y1; y += step) {
    const got = picShows(els, img, [x, y]), exp = want([x, y]);
    if (got !== exp && bad.length < 6) bad.push(`${x}x${y} ${got ? 'shows' : 'hidden'}, should be ${exp ? 'shown' : 'hidden'}`);
  }
  assert.deepEqual(bad, [], `${what}: ${bad.join('; ')}`);
}

/** Whether nothing of a drawing's pictures shows anywhere: no picture, or each with a box of no size. */
function nothingShows(src: string): void {
  const els = ok(src);
  for (const img of images(els)) {
    const b = boxOf(frameOf(els, img));
    assert.ok(b, `${src}: a picture with no box would show at its own size`);
    assert.ok(!(b.w > 0 && b.h > 0) || opacityOf(els, img) === 0, `${src}: the picture has no size (${b.w}x${b.h})`);
  }
}

const rt = makeRuntime();
/** A draw block built by running Trebol, so its words are bound as an app's would be. */
function run(src: string): Cell {
  const r = doSource(rt, src);
  if (r.k !== 'done') assert.fail(`${src}: ${r.k === 'error' ? form(errorField(r.e, 'message')) : r.k}`);
  return r.v;
}

const near = (a: number, b: number, msg: string, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} is not ${b}`);

// ---------- the tests ----------

describe('image: where it is drawn (draw.md image)', () => {
  test('with two corners it fills their box', () => {
    region('image %a.png 10x20 60x70', inBox([10, 20], [60, 70]));
  });
  test('the two corners may be given in any order: the picture fills the box between them', () => {
    for (const c of ['60x70 10x20', '10x70 60x20', '60x20 10x70']) region(`image %a.png ${c}`, inBox([10, 20], [60, 70]));
  });
  test('stretched to the box: the picture is not kept in its proportions, it fills the box', () => {
    const els = ok('image %a.png 0x0 100x20');
    const f = frameOf(els, onePic(els));
    // a picture fills a box of other proportions only when it is not fitted inside it
    const img = onePic(els);
    const fitted = (e: El) => e.attrs.preserveAspectRatio !== undefined && e.attrs.preserveAspectRatio !== 'none';
    assert.ok(!fitted(img) && img.attrs.preserveAspectRatio === 'none' || (f !== img && f.attrs.preserveAspectRatio === 'none'),
      `stretched, not fitted: ${JSON.stringify(img.attrs)}`);
  });
  test('two corners in the same place draw nothing', () => {
    nothingShows('image %a.png 50x50 50x50');
    nothingShows('image %a.png 0x0 0x0');
  });
  test('two corners on one line draw nothing', () => {
    nothingShows('image %a.png 10x50 90x50');
    nothingShows('image %a.png 50x10 50x90');
  });
  test('with one corner it is at its own size there', () => {
    const els = ok('image %a.png 30x40');
    const [x, y] = cornerOf(els, onePic(els));
    near(x, 30, 'left edge'); near(y, 40, 'top edge');
  });
  test('with no corner it is at its own size at 0x0', () => {
    const els = ok('image %a.png');
    const [x, y] = cornerOf(els, onePic(els));
    near(x, 0, 'left edge'); near(y, 0, 'top edge');
  });
  test('corners outside the canvas or negative draw without an error, where they say', () => {
    region('image %a.png -40x-40 20x30', inBox([-40, -40], [20, 30]), { from: [-50, -50] });
    region('image %a.png 200x200 300x300', () => false);
  });
});

describe('image: the source (draw.md image)', () => {
  test('a file is drawn from its address', () => {
    assert.match(hrefOf(onePic(ok('image %logo.png 0x0 10x10'))), /logo\.png$/);
    assert.match(hrefOf(onePic(ok('image %pics/two.svg 0x0 10x10'))), /pics\/two\.svg$/);
  });
  test('a url is drawn from its address', () => {
    assert.equal(hrefOf(onePic(ok('image https://example.com/a.png 0x0 10x10'))), 'https://example.com/a.png');
  });
  test('a word set to a file or a url draws what it is set to', () => {
    const f = run('logo: %logo.png [image logo 0x0 10x10]');
    assert.match(hrefOf(onePic(ok(f))), /logo\.png$/);
    const u = run('far: https://example.com/b.png [image far 10x10]');
    assert.equal(hrefOf(onePic(ok(u))), 'https://example.com/b.png');
  });
  test('a word set to a file, with corners, crop and percent after it, is read as the source', () => {
    const els = ok(run('logo: %logo.png [image logo 10x10 50x50 30%]'));
    region(els, inBox([10, 10], [50, 50]));
    near(opacityOf(els, onePic(els)), 0.3, 'percent');
  });
  test('a word that is not set is an error that names the word', () => {
    const e = err(run('[image no-such-picture-word 0x0 10x10]'));
    assert.match(e, /no-such-picture-word/);
  });
  test('a word set to something that is no file or url is an error that names the word', () => {
    for (const [v, w] of [['42', 'pic-int'], ['"logo.png"', 'pic-str'], ['[a b]', 'pic-blk'], ['none', 'pic-none']] as const) {
      const e = err(run(`${w}: ${v} [image ${w} 0x0 10x10]`));
      assert.match(e, new RegExp(w), `${w}: ${v}: ${e}`);
    }
  });
  // docs: the source is "file | url | word"; a string or a block is neither
  test('a string or a block as the source is an error that names image', () => {
    for (const s of ['image "logo.png" 0x0 10x10', 'image [logo] 0x0 10x10', 'image 10x10 20x20', 'image']) {
      assert.match(err(s), /image/, s);
    }
  });
});

describe('image: crop (draw.md image)', () => {
  test('with no corner, the part keeps its own size in pixels, at 0x0', () => {
    region('image %a.png crop 5x5 20x30', inBox([0, 0], [20, 30]));
  });
  test('with one corner, the part keeps its own size in pixels, at the corner', () => {
    region('image %a.png 30x40 crop 5x5 20x30', inBox([30, 40], [50, 70]));
  });
  test('with two corners, the part is stretched to their box, the corners in any order', () => {
    region('image %a.png 10x10 90x60 crop 20x0 20x20', inBox([10, 10], [90, 60]));
    region('image %a.png 90x60 10x10 crop 20x0 20x20', inBox([10, 10], [90, 60]));
  });
  test('two equal corners with crop still draw nothing', () => nothingShows('image %a.png 40x40 40x40 crop 0x0 10x10'));
  test('a size of 0x0 or less is an error that names crop', () => {
    for (const s of ['0x0', '0x10', '10x0', '-5x10', '10x-1', '-3x-3']) {
      for (const c of ['', '10x10', '10x10 50x50']) {
        const e = err(`image %a.png ${c} crop 0x0 ${s}`);
        assert.match(e, /crop/, `crop ${s} with corners "${c}": ${e}`);
      }
    }
  });
  test('crop with no offset or no size is an error that names crop', () => {
    for (const s of ['image %a.png crop', 'image %a.png crop 10x10', 'image %a.png 0x0 10x10 crop 50%']) assert.match(err(s), /crop/, s);
  });
  test('an offset outside the picture is no error (the part shows nothing)', () => {
    ok('image %a.png 0x0 100x100 crop 5000x5000 10x10');
    ok('image %a.png 0x0 100x100 crop -50x-50 10x10');
  });
  test('crop with a percent after it', () => {
    const els = ok('image %a.png 10x10 crop 0x0 20x20 40%');
    region(els, inBox([10, 10], [30, 30]));
    near(opacityOf(els, onePic(els)), 0.4, 'percent');
  });
});

describe('image: percent (draw.md image)', () => {
  const pct = (s: string) => { const els = ok(s); return opacityOf(els, onePic(els)); };
  test('a percent shows that much of it', () => {
    near(pct('image %a.png 0x0 10x10 50%'), 0.5, '50%');
    near(pct('image %a.png 0x0 10x10 25%'), 0.25, '25%');
    near(pct('image %a.png 10x10 30%'), 0.3, 'one corner, 30%');
    near(pct('image %a.png 30%'), 0.3, 'no corner, 30%');
  });
  test('with no percent all of it shows', () => near(pct('image %a.png 0x0 10x10'), 1, 'no percent'));
  test('0% is not seen, 100% all of it', () => {
    near(pct('image %a.png 0x0 10x10 0%'), 0, '0%');
    near(pct('image %a.png 0x0 10x10 100%'), 1, '100%');
  });
  test('more than 100% counts as 100%, less than 0% as 0%', () => {
    near(pct('image %a.png 0x0 10x10 150%'), 1, '150%');
    near(pct('image %a.png 0x0 10x10 100000%'), 1, '100000%');
    near(pct('image %a.png 0x0 10x10 -20%'), 0, '-20%');
  });
});

describe("image: Red's forms Trebol does not draw are errors that say so (draw.md image)", () => {
  test('a key color is an error that says it is about a key color', () => {
    for (const s of ['image %a.png 0x0 10x10 255.255.255', 'image %a.png 255.0.0', 'image %a.png 10x10 0.0.0']) {
      const e = err(s);
      assert.match(e, /image/, s);
      assert.match(e, /key/i, `${s}: says key color: ${e}`);
    }
  });
  test('four corners are an error that says the picture would be skewed', () => {
    const e = err('image %a.png 0x0 100x0 100x100 0x100');
    assert.match(e, /image/);
    assert.match(e, /skew|four/i, `says why: ${e}`);
  });
  // docs: written with [top-left [bottom-right]], so three corners are not a form of image either
  test('three corners are an error that names image', () => assert.match(err('image %a.png 0x0 10x10 20x20'), /image/));
});

describe('image: transforms, push, clip and shadow apply to it as to a shape (draw.md image)', () => {
  test('a translate before it moves it, one after it does not', () => {
    region('translate 20x10 image %a.png 0x0 30x30', inBox([20, 10], [50, 40]));
    region('image %a.png 0x0 30x30 translate 20x10', inBox([0, 0], [30, 30]));
  });
  test('a rotate before it turns it', () => {
    // a half turn around 50x50 takes the box 0..30 x 0..20 to 70..100 x 80..100
    region('rotate 180 50x50 image %a.png 0x0 30x20', inBox([70, 80], [100, 100]));
    // a quarter turn around 0x0 takes x to y: the box 10..40 x 0..20 to -20..0 x 10..40
    region('rotate 90 image %a.png 10x0 40x20', inBox([-20, 10], [0, 40]), { from: [-30, -30] });
  });
  test('a scale before it makes it bigger or smaller, one after it does not', () => {
    region('scale 2 image %a.png 5x5 25x15', inBox([10, 10], [50, 30]));
    region('scale 2 0.5 image %a.png 5x40 25x80', inBox([10, 20], [50, 40]));
    region('image %a.png 5x5 25x15 scale 2', inBox([5, 5], [25, 15]));
  });
  test('transforms move a cut part and a picture at its own size too', () => {
    region('translate 50x50 image %a.png crop 0x0 20x10', inBox([50, 50], [70, 60]));
    const els = ok('translate 25x35 image %a.png');
    const [x, y] = cornerOf(els, onePic(els));
    near(x, 25, 'left'); near(y, 35, 'top');
  });
  test('inside a push it takes the push\'s transforms, and what the push sets ends with it', () => {
    const els = ok('push [translate 50x0 image %a.png 0x0 20x20] image %a.png 0x50 20x70');
    region(els, inBox([50, 0], [70, 20]), { pic: 0 });
    region(els, inBox([0, 50], [20, 70]), { pic: 1 });
  });
  test('a clip before it shows it only inside the box', () => {
    region('clip 0x0 50x100 image %a.png 0x0 100x100', inBox([0, 0], [50, 100]));
    region('clip 20x20 60x60 image %a.png 0x0 100x100 crop 0x0 10x10', inBox([20, 20], [60, 60]));
    region('clip 0x0 50x100 image %a.png 10x10 crop 0x0 80x30', inBox([10, 10], [50, 40]));
  });
  test('a clip block clips only the pictures inside it', () => {
    const els = ok('clip 0x0 50x100 [image %a.png 0x0 100x50] image %a.png 0x50 100x100');
    region(els, inBox([0, 0], [50, 50]), { pic: 0 });
    region(els, inBox([0, 50], [100, 100]), { pic: 1 });
  });
  test('a shadow falls under it, a cut part and a faint one too; shadow off takes it away', () => {
    for (const s of ['image %a.png 0x0 20x20', 'image %a.png 10x10 crop 0x0 10x10', 'image %a.png 0x0 20x20 50%', 'image %a.png']) {
      const els = ok(`shadow 3x4 2 0 black 50% ${s}`);
      const c = casts(castOf(els, onePic(els)));
      assert.equal(c.length, 1, `${s}: one shadow`);
      near(c[0]!.dx, 3, `${s}: dx`); near(c[0]!.dy, 4, `${s}: dy`);
    }
    const els = ok('shadow 3x4 image %a.png 0x0 20x20 shadow off image %a.png 30x30 50x50');
    assert.equal(filterOf(els, images(els)[1]!), null, 'no shadow after shadow off');
  });
  test('the shadow is clipped with it', () => {
    const els = ok('shadow 20x20 0 0 black 100% clip 0x0 50x100 image %a.png 10x10 40x40');
    const img = onePic(els);
    assert.ok(filterOf(els, img), 'a shadow');
    // the filter is applied inside the clip: some element with the clip-path is the image or wraps the filtered one
    const chain = [...(path(els, img) ?? []), img];
    const fi = chain.findIndex(e => ref(e.attrs.filter)), ci = chain.findIndex(e => ref(e.attrs['clip-path']));
    assert.ok(ci >= 0, 'clipped');
    assert.ok(ci < fi || (ci === fi), 'the clip is around the shadow, not inside it');
  });
});

describe('image: a canvas with stretch (draw.md image)', () => {
  const wide: Spread = { x: 3, y: 1 };
  test('the two corners spread as any point', () => {
    region('image %a.png 10x0 50x20', inBox([30, 0], [150, 20]), { spread: wide, to: [300, 100] });
  });
  test('one corner spreads, the picture keeps its own size', () => {
    const els = ok('image %a.png 10x10', wide);
    const [x, y] = cornerOf(els, onePic(els));
    near(x, 30, 'the corner spreads'); near(y, 10, 'and not down');
  });
  test('the part crop cuts stays in its own pixels', () => {
    region('image %a.png 10x10 crop 0x0 20x20', inBox([30, 10], [50, 30]), { spread: wide, to: [300, 100] });
    region('image %a.png crop 0x0 20x20', inBox([0, 0], [20, 20]), { spread: wide, to: [300, 100] });
  });
  test('a crop stretched to two corners spreads with them', () => {
    region('image %a.png 10x0 50x20 crop 0x0 5x5', inBox([30, 0], [150, 20]), { spread: wide, to: [300, 100] });
  });
});

describe('image: a name (draw.md set-word, image)', () => {
  test('a set-word before it names it as a shape', () => {
    const els = ok('pic: image %a.png 0x0 10x10');
    const chain = [...(path(els, onePic(els)) ?? []), onePic(els)];
    assert.ok(chain.some(e => e.attrs['data-shape'] === 'pic'), 'the picture carries its name');
  });
  test('a name on a cut part, and two pictures with two names', () => {
    const els = ok('one: image %a.png 0x0 10x10 crop 0x0 5x5 two: image %b.png 20x20');
    const name = (img: El) => [...(path(els, img) ?? []), img].map(e => e.attrs['data-shape']).find(Boolean);
    assert.deepEqual(images(els).map(name), ['one', 'two']);
  });
  test('the word is not set', () => {
    run('[unset-picture-name: image %a.png 0x0 10x10]');
    const r = doSource(rt, 'value? \'unset-picture-name');
    assert.equal(r.k === 'done' && form(r.v), 'false');
  });
});

describe('image: a drawing that changes (draw.md image, top)', () => {
  function frame(from: string, to: string, part: number) {
    const a = block(from), b = block(to);
    const t = tweenTo(a, drawSvg(a, { x: 1, y: 1 }, 'cv').kids, b, { x: 1, y: 1 }, 'cv');
    if (!t) return null;
    const f = tweenAt(t, part);
    valid(f.els, `${part} of the way`);
    return f.els;
  }
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  test('drawn again with other corners, it moves there', () => {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const els = frame('image %a.png 0x0 20x20', 'image %a.png 60x40 100x100', t);
      assert.ok(els, `${t}: the same drawing with other corners moves`);
      region(els, inBox([lerp(0, 60, t), lerp(0, 40, t)], [lerp(20, 100, t), lerp(20, 100, t)]), { step: 2.5 });
    }
  });
  test('a cut part with other corners moves there, and its cut with it', () => {
    const els = frame('image %a.png 0x0 20x20 crop 0x0 10x10', 'image %a.png 40x40 80x80 crop 0x0 10x10', 0.5);
    assert.ok(els);
    region(els, inBox([20, 20], [50, 50]), { step: 2.5 });
  });
  test('drawn again with another percent, it fades there', () => {
    const els = frame('image %a.png 0x0 20x20 20%', 'image %a.png 0x0 20x20 80%', 0.5);
    assert.ok(els, 'another percent moves');
    near(opacityOf(els, onePic(els)), 0.5, 'half way', 1e-3);
    const none = frame('image %a.png 0x0 20x20 100%', 'image %a.png 0x0 20x20 0%', 0.5);
    assert.ok(none, 'from all of it to none');
    near(opacityOf(none, onePic(none)), 0.5, 'half way to unseen', 1e-3);
  });
  test('another file shows at once', () => {
    const t = tweenTo(block('image %a.png 0x0 20x20'), ok('image %a.png 0x0 20x20'), block('image %b.png 0x0 20x20'), { x: 1, y: 1 }, 'cv');
    if (t) for (const part of [0, 0.1, 0.5, 0.9]) {
      const els = tweenAt(t, part).els;
      for (const img of images(els)) assert.match(hrefOf(img), /b\.png$/, `${part}: the new file already`);
    }
  });
  test('another file with moved corners shows the new file at once', () => {
    const t = tweenTo(block('image %a.png 0x0 20x20'), ok('image %a.png 0x0 20x20'), block('image %b.png 50x50 90x90'), { x: 1, y: 1 }, 'cv');
    if (t) for (const part of [0, 0.5]) for (const img of images(tweenAt(t, part).els)) assert.match(hrefOf(img), /b\.png$/, `${part}`);
  });
  test('a crop that appears, or a corner that is added, is another drawing: drawn at once', () => {
    assert.equal(frame('image %a.png 0x0 20x20', 'image %a.png 0x0 20x20 crop 0x0 5x5', 0.5), null);
    assert.equal(frame('image %a.png 10x10', 'image %a.png 10x10 50x50', 0.5), null);
  });
});

describe('image: many pictures, ids and the page', () => {
  test('a drawing with a thousand pictures draws quickly, each where it says', () => {
    const src = Array.from({ length: 1000 }, (_, i) => `image %p${i % 7}.png ${i % 100}x${Math.floor(i / 100)} ${(i % 100) + 1}x${Math.floor(i / 100) + 1}`).join(' ');
    const t0 = performance.now();
    const els = ok(src);
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `drawn in ${Math.round(ms)} ms`);
    const imgs = images(els);
    assert.equal(imgs.length, 1000);
    for (const [i, img] of imgs.entries()) assert.ok(picShows(els, img, [(i % 100) + 0.5, Math.floor(i / 100) + 0.5]), `picture ${i}`);
  });
  test('a thousand cut, faint, shadowed pictures under a clip draw without an error', () => {
    const src = 'shadow 1x1 clip 0x0 50x50 ' + Array.from({ length: 1000 }, (_, i) => `image %a.png ${i % 50}x0 crop 0x0 2x2 ${i % 100}%`).join(' ');
    assert.equal(images(ok(src)).length, 1000);
  });
  test('two canvases with the same pictures, crops, clips and shadows have no id in common', () => {
    const src = 'shadow 2x2 clip 0x0 50x50 image %a.png 0x0 40x40 crop 0x0 5x5 push [clip 10x10 20x20 exclude image %b.png 30%]';
    const a = ok(src, undefined, 'canvas-a'), b = ok(src, undefined, 'canvas-b');
    const ia = new Set(all(a).map(e => e.attrs.id).filter(Boolean));
    for (const e of all(b)) {
      if (e.attrs.id) assert.ok(!ia.has(e.attrs.id), `id ${e.attrs.id} is on both canvases`);
      for (const k of ['clip-path', 'filter', 'mask']) { const id = ref(e.attrs[k]); if (id) assert.ok(!ia.has(id), `${k} url(#${id}) is canvas a's`); }
    }
  });
  test('nothing reaches outside the canvas: no style or script element, no foreign content', () => {
    const els = ok('shadow 2x2 image %a.png 0x0 40x40 crop 0x0 5x5 50% image https://example.com/x.png');
    assert.ok(!all(els).some(e => ['style', 'script', 'foreignObject', 'a'].includes(e.tag)), 'no element that reaches the page');
  });
  test('a picture adds no focus stop or link of its own', () => {
    const els = ok('pic: image %a.png 0x0 40x40 image %b.png 50x50 crop 0x0 5x5');
    for (const e of all(els)) {
      assert.equal(e.attrs.tabindex, undefined, `${e.tag} takes no focus`);
      assert.notEqual(e.tag, 'a', 'no link');
      assert.equal(e.attrs.focusable === 'true', false, `${e.tag} is not focusable`);
    }
  });
});
