// Clipping for the draw dialect: what part of the canvas the shapes after a clip show in.
//
//   clip 10x10 90x50 box 0x0 100x60          ; only the part of the box inside 10x10 90x50
//   clip 0x0 50x60 clip 40x0 100x60 union   ; the two together
//   clip 20x20 80x40 exclude [circle 50x30 30]
//
// A clip is a region: boxes, each in the space it was drawn in, joined as the modes say. Every shape drawn
// inside it points to an SVG clipPath made for the region as seen from the shape's own space, so a translate
// or rotate between two clips keeps each box where it was put. A clipPath and not a mask, even for xor and
// exclude, because the pointer goes through what a mask hides. Ids come from the canvas in the order the
// block makes them, as gradients do.

import { K, spell, type Cell, type WordCell } from '../core/index.ts';
import { svgEl, DrawError, type El, type Spread } from './draw.ts';
import type { Paint } from './draw-paint.ts';
import { times, inverse, IDENTITY, type Matrix } from './draw-matrix.ts';

/** A part of the canvas: a box in the space it was drawn in, all but a part, or two parts joined. */
export type Region =
  | { k: 'box'; x: number; y: number; w: number; h: number; m: Matrix }
  | { k: 'not'; a: Region }
  | { k: 'union' | 'intersect' | 'xor' | 'exclude'; a: Region; b: Region };

export const CLIP_FORM = 'clip top-left bottom-right [replace | intersect | union | xor | exclude] [commands]';

const MODES = ['replace', 'intersect', 'union', 'xor', 'exclude'];

/** Far past any canvas: the whole of it, for a region with no edge on some side. */
const ALL = 1e6;

/**
 * Reads what follows the word clip at i: the region it makes from the one in force, under the transform in
 * force, the commands it is for when a block follows, and where reading stopped.
 */
export function readClip(d: Cell[], at: number, spread: Spread, held: Region | null, m: Matrix): { region: Region | null; block: Cell | null; i: number } {
  let i = at;
  const point = (): [number, number] => {
    const c = d[i];
    if (c === undefined || c.t !== K.Pair) {
      if (c !== undefined && c.t === K.Block) {
        throw new DrawError(`draw: clip takes two corners of a box: there are no shapes to clip to yet; clip is written ${CLIP_FORM}`);
      }
      throw new DrawError(`draw: clip is written ${CLIP_FORM}`);
    }
    i++;
    return [c.x * spread.x, c.y * spread.y];
  };
  const [x1, y1] = point();
  const [x2, y2] = point();
  const box: Region = { k: 'box', x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), m };
  const w = d[i] !== undefined && (d[i]!.t === K.Word || d[i]!.t === K.LitWord) ? spell((d[i] as WordCell).sym).toLowerCase() : null;
  let mode = 'replace';
  if (w !== null && MODES.includes(w)) {
    mode = w;
    i++;
  }
  const next = d[i];
  const block = next !== undefined && next.t === K.Block ? next : null;
  if (block !== null) i++;
  return { region: join(held, box, mode), block, i };
}

/** The region a clip makes: its box with the one in force, as the mode says. Null is the whole canvas. */
function join(held: Region | null, box: Region, mode: string): Region | null {
  if (mode === 'replace' || (held === null && mode === 'intersect')) return box;
  if (held === null) {
    // the whole canvas with a box: a union is still all of it, and the rest is all of it but the box
    return mode === 'union' ? null : { k: 'not', a: box };
  }
  return { k: mode as 'union' | 'intersect' | 'xor' | 'exclude', a: held, b: box };
}

/**
 * The clip-path a shape drawn under transform m takes to show only inside the region. Made the first time,
 * shared after. Always a clipPath, never a mask, so the pointer finds a shape only where it shows.
 */
export function clipAttr(region: Region, m: Matrix, kit: Paint): [string, string] {
  return ['clip-path', clipDef(region, false, inverse(m), kit)];
}

/** Made once per paint and key: the same region seen from the same space is one def. */
function once(kit: Paint, key: string, make: (id: string) => El): string {
  const made = kit.filters.get(key);
  if (made !== undefined) return made;
  const id = `${kit.ids}-${++kit.count}`;
  kit.defs.push(make(id));
  const url = `url(#${id})`;
  kit.filters.set(key, url);
  return url;
}

function clipDef(r: Region, out: boolean, back: Matrix, kit: Paint): string {
  return once(kit, JSON.stringify(['clip', r, out, back]), id => svgEl('clipPath', { id }, shapes(r, out, back, kit)));
}

/**
 * The shapes whose union is the region, or all but it when `out`, in the space `back` takes the canvas to.
 * All but a box is one path around the whole canvas with the box cut out of it; the rest follows from
 * that: all but a union is what both leave, all but what both share is what either leaves.
 */
function shapes(r: Region, out: boolean, back: Matrix, kit: Paint): El[] {
  if (r.k === 'box') {
    const t = times(back, r.m);
    const a: Record<string, string | number> = out
      ? { d: `M${-ALL},${-ALL} H${2 * ALL} V${2 * ALL} H${-ALL} Z M${round(r.x)},${round(r.y)} h${round(r.w)} v${round(r.h)} h${round(-r.w)} Z`, 'clip-rule': 'evenodd' }
      : { x: r.x, y: r.y, width: r.w, height: r.h };
    if (t.some((v, k) => Math.abs(v - IDENTITY[k]!) > 1e-9)) a['transform'] = `matrix(${t.map(v => Math.round(v * 1e4) / 1e4).join(' ')})`;
    return [svgEl(out ? 'path' : 'rect', a)];
  }
  if (r.k === 'not') return shapes(r.a, !out, back, kit);
  const either = (p: El[], q: El[]): El[] => [...p, ...q];
  // what both show: each shape of the second, clipped to the first and to what clipped it already
  const both = (a: Region, aOut: boolean, b: Region, bOut: boolean): El[] => shapes(b, bOut, back, kit).map(s => {
    const had = s.attrs['clip-path'];
    const url = once(kit, JSON.stringify(['clip', a, aOut, back, had ?? null]), id => {
      const at: Record<string, string> = { id };
      if (had !== undefined) at['clip-path'] = had;
      return svgEl('clipPath', at, shapes(a, aOut, back, kit));
    });
    return { ...s, attrs: { ...s.attrs, 'clip-path': url } };
  });
  const { a, b } = r;
  switch (r.k) {
    case 'union': return out ? both(a, true, b, true) : either(shapes(a, false, back, kit), shapes(b, false, back, kit));
    case 'intersect': return out ? either(shapes(a, true, back, kit), shapes(b, true, back, kit)) : both(a, false, b, false);
    case 'exclude': return out ? either(shapes(a, true, back, kit), shapes(b, false, back, kit)) : both(a, false, b, true);
    case 'xor': return out
      ? either(both(a, false, b, false), both(a, true, b, true))
      : either(both(a, false, b, true), both(b, false, a, true));
  }
}

const round = (n: number): string => String(Math.round(n * 100) / 100);
