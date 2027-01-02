// Pictures in the draw dialect, as in Red's `image`:
//
//   image %logo.png                          ; at the top-left corner, its own size
//   image photo 10x10 90x70                  ; a word set to a file or url, stretched to fill the box
//   image %sheet.png 0x0 crop 32x0 32x32     ; only a part of it: 32x32 from 32x0
//   image %logo.png 10x10 50%                ; half of it shown
//
// The picture is an SVG <image> whose href the browser host gives through the asset hook, as for the
// `image` face. Red's key color (a color made transparent) has no exact SVG filter, and Red's four-point
// form (a skewed picture) is not drawn by Red either: both are errors that say so.

import type { Cell, WordCell } from '../../../src/core/index.ts';
import type { El, Spread } from '../../../src/host/draw.ts';
import type { Host } from '../../../src/host/addons.ts';
import { host } from './paint-host.ts';

// Trebol's, through the host paint is installed into
const svgEl = (...a: Parameters<Host['draw']['svgEl']>): El => host.draw.svgEl(...a);
const bounded = (n: number): number => host.draw.bounded(n);

export const IMAGE_FORM = 'image file | url | word [top-left [bottom-right]] [crop offset size] [percent]';

const round = (n: number): number => Math.round(n * 100) / 100;

const fail = (why = ''): never => {
  throw new host.draw.DrawError(`draw: image is written ${IMAGE_FORM}${why}`);
};

/** The address of the picture: a file, a url, or a word set to one. */
function source(c: Cell | undefined): string {
  if (c === undefined) return fail();
  if (c.t === host.core.K.File || c.t === host.core.K.Url) return host.address(c)!;
  if (c.t === host.core.K.Word) {
    const v = host.core.getWord(c as WordCell);
    if (v !== null && (v.t === host.core.K.File || v.t === host.core.K.Url)) return host.address(v)!;
    throw new host.draw.DrawError(`draw: image ${host.core.spell((c as WordCell).sym)} is not set to a file or a url`);
  }
  return fail();
}

/**
 * Reads an image at d[i], just after the word `image`: the element that draws it and where the block goes on.
 * `shade` gives the attributes of the shadows and clip in force; they go on the picture, or on what holds it.
 */
export function readImage(d: Cell[], i: number, spread: Spread, shade: (a: Record<string, string | number>) => Record<string, string | number>): { el: El; i: number } {
  const href = source(d[i++]);
  const pt = (): [number, number] | null => {
    const c = d[i];
    if (c === undefined || c.t !== host.core.K.Pair) return null;
    i++;
    return [bounded(c.x) * spread.x, bounded(c.y) * spread.y];
  };
  const at = pt() ?? [0, 0];
  const to = pt();
  if (d[i]?.t === host.core.K.Pair) fail(': one or two points: a picture cannot be skewed');
  let crop: [number, number, number, number] | null = null;
  const w = d[i];
  if (w !== undefined && w.t === host.core.K.Word && host.core.spell((w as WordCell).sym).toLowerCase() === 'crop') {
    const o = d[i + 1];
    const s = d[i + 2];
    if (o === undefined || o.t !== host.core.K.Pair || s === undefined || s.t !== host.core.K.Pair) return fail('; crop is written crop offset size');
    if (s.x <= 0 || s.y <= 0) throw new host.draw.DrawError('draw: image crop takes a size bigger than 0x0: crop offset size');
    crop = [bounded(o.x), bounded(o.y), bounded(s.x), bounded(s.y)];
    i += 3;
  }
  let opacity: number | null = null;
  const p = d[i];
  if (p !== undefined && p.t === host.core.K.Percent) {
    opacity = Math.min(1, Math.max(0, p.v));
    i++;
  } else if (p !== undefined && p.t === host.core.K.Tuple) {
    throw new host.draw.DrawError('draw: image has no key color (a color made transparent): an SVG filter cannot pick out one color exactly; '
      + 'use a picture with transparent parts (PNG, WebP or SVG)');
  }

  // the box it fills: the two corners, else the part cut, else its own size
  const box: Record<string, string | number> = { x: round(Math.min(at[0], to?.[0] ?? at[0])), y: round(Math.min(at[1], to?.[1] ?? at[1])) };
  if (to !== null) {
    box['width'] = round(Math.abs(to[0] - at[0]));
    box['height'] = round(Math.abs(to[1] - at[1]));
  } else if (crop !== null) {
    box['width'] = crop[2];
    box['height'] = crop[3];
  }
  const seen = (a: Record<string, string | number>): Record<string, string | number> => {
    if (opacity !== null) a['opacity'] = round(opacity);
    return shade(a);
  };
  if (crop === null) {
    const a: Record<string, string | number> = { href, ...box };
    if (to !== null) a['preserveAspectRatio'] = 'none';
    return { el: svgEl('image', seen(a)), i };
  }
  // a part of it: a window onto the picture at its own size, the part cut stretched to the box
  const view = svgEl('svg', { ...box, viewBox: crop.join(' '), preserveAspectRatio: 'none', overflow: 'hidden' }, [svgEl('image', { href })]);
  const a = seen({});
  return { el: Object.keys(a).length === 0 ? view : svgEl('g', a, [view]), i };
}
