// Clipping for the draw dialect: what part of the canvas the shapes after a clip show in.
//
//   clip 10x10 90x50 box 0x0 100x60          ; only the part of the box inside 10x10 90x50
//   clip 0x0 50x60 clip 40x0 100x60 union   ; the two together
//   clip 20x20 80x40 exclude [circle 50x30 30]
//
// A clip is a region: boxes, each in the space it was drawn in, joined as the modes say. Every shape drawn
// inside it points to an SVG clipPath made for the region as seen from the shape's own space (all but a box
// is the whole canvas, a canvas past each edge, with the box cut out), so a translate
// or rotate between two clips keeps each box where it was put. A clipPath and not a mask, even for xor and
// exclude, because the pointer goes through what a mask hides. Ids come from the canvas in the order the
// block makes them, as gradients do.

import type { Cell, WordCell } from '../../../src/core/index.ts';
import type { El, Spread } from '../../../src/host/draw.ts';
import { kept, type Paint } from './draw-paint.ts';
import type { Matrix } from '../../../src/host/draw-matrix.ts';
import type { Host } from '../../../src/host/addons.ts';
import { host } from './paint-host.ts';

// Trebol's, through the host paint is installed into
const svgEl = (...a: Parameters<Host['draw']['svgEl']>): El => host.draw.svgEl(...a);
const bounded = (n: number): number => host.draw.bounded(n);
const times = (a: Matrix, b: Matrix): Matrix => host.draw.matrix.times(a, b);
const inverse = (m: Matrix): Matrix => host.draw.matrix.inverse(m);

/** A part of the canvas: a box in the space it was drawn in, all but a part, or two parts joined. */
export type Region =
  | { k: 'box'; x: number; y: number; w: number; h: number; m: Matrix; n: number }
  | { k: 'not'; a: Region }
  | { k: 'union' | 'intersect' | 'xor' | 'exclude'; a: Region; b: Region };

export const CLIP_FORM = 'clip top-left bottom-right [replace | intersect | union | xor | exclude] [commands]';

const MODES = ['replace', 'intersect', 'union', 'xor', 'exclude'];

/** Far past any canvas: the whole of it, for a region with no edge on some side. */
const ALL = 1e6;

/**
 * Reads what follows the word clip at i: the region it makes from the one in force, under the transform in
 * force, the commands it is for when a block follows, and where reading stopped. n numbers the clip command
 * in the order the block runs it, so two boxes that happen to be the same are still two.
 */
export function readClip(d: Cell[], at: number, spread: Spread, held: Region | null, m: Matrix, n: number): { region: Region | null; block: Cell | null; i: number } {
  let i = at;
  const point = (): [number, number] => {
    const c = d[i];
    if (c === undefined || c.t !== host.core.K.Pair) {
      if (i === at && c !== undefined && c.t === host.core.K.Block) {
        throw new host.draw.DrawError(`draw: clip takes two corners of a box: there are no shapes to clip to yet; clip is written ${CLIP_FORM}`);
      }
      throw new host.draw.DrawError(`draw: clip is written ${CLIP_FORM}`);
    }
    i++;
    return [bounded(c.x) * spread.x, bounded(c.y) * spread.y];
  };
  const [x1, y1] = point();
  const [x2, y2] = point();
  const box: Region = { k: 'box', x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), m, n };
  const w = d[i] !== undefined && (d[i]!.t === host.core.K.Word || d[i]!.t === host.core.K.LitWord) ? host.core.spell((d[i] as WordCell).sym).toLowerCase() : null;
  let mode = 'replace';
  if (w !== null && MODES.includes(w)) {
    mode = w;
    i++;
  }
  const next = d[i];
  const block = next !== undefined && next.t === host.core.K.Block ? next : null;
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
 * shared after. Always a clipPath, never a mask, so the pointer finds a shape only where it shows. `space`
 * numbers the transform m comes from. Defs are shared by which clip commands and which transform they come
 * from, never by what they say: two drawings of the same shape make the same defs, so one moves into the
 * other even when two boxes meet or part between them.
 */
export function clipAttr(region: Region, m: Matrix, space: number, kit: Paint): [string, string] {
  return ['clip-path', clipDef(region, false, inverse(m), `${space}`, kit)];
}

/** The region by the clip commands it comes from, for a key. */
const named = (r: Region): string => r.k === 'box' ? `${r.n}` : r.k === 'not' ? `(not ${named(r.a)})` : `(${r.k} ${named(r.a)} ${named(r.b)})`;

/** Made once per paint and key: the same region seen from the same space is one def. */
function once(kit: Paint, key: string, make: (id: string) => El): string {
  const made = kept(kit).filters.get(key);
  if (made !== undefined) return made;
  const id = `${kit.ids}-${++kit.count}`;
  kit.defs.push(make(id));
  const url = `url(#${id})`;
  kept(kit).filters.set(key, url);
  return url;
}

function clipDef(r: Region, out: boolean, back: Matrix, space: string, kit: Paint): string {
  return once(kit, `clip ${named(r)} ${out} ${space}`, id => svgEl('clipPath', { id }, shapes(r, out, back, space, kit)));
}

/**
 * The shapes whose union is the region, or all but it when `out`, in the space `back` takes the canvas to.
 * All but a box is one path around the whole canvas with the box cut out of it; the rest follows from
 * that: all but a union is what both leave, all but what both share is what either leaves.
 */
function shapes(r: Region, out: boolean, back: Matrix, space: string, kit: Paint): El[] {
  if (r.k === 'box') {
    // the corners taken into the shape's own space, never a transform on the clip shape: a clip-path on a
    // clipPath child is read in the child's space after its transform, so a transform would move what clips it
    const t = times(back, r.m);
    const box = ring(t, [r.x, r.y, r.x + r.w, r.y + r.h]);
    if (!out) return [svgEl('path', { d: box })];
    const [w, h] = kit.view ?? [ALL, ALL];
    return [svgEl('path', { d: `${ring(back, [-w, -h, 2 * w, 2 * h])} ${box}`, 'clip-rule': 'evenodd' })];
  }
  if (r.k === 'not') return shapes(r.a, !out, back, space, kit);
  const either = (p: El[], q: El[]): El[] => [...p, ...q];
  // what both show: each shape of the second, clipped to the first and to what clipped it already
  const both = (a: Region, aOut: boolean, b: Region, bOut: boolean): El[] => shapes(b, bOut, back, space, kit).map(s => {
    const had = s.attrs['clip-path'];
    const url = once(kit, `clip ${named(a)} ${aOut} ${space} ${had ?? ''}`, id => {
      const at: Record<string, string> = { id };
      if (had !== undefined) at['clip-path'] = had;
      return svgEl('clipPath', at, shapes(a, aOut, back, space, kit));
    });
    return { ...s, attrs: { ...s.attrs, 'clip-path': url } };
  });
  const { a, b } = r;
  switch (r.k) {
    case 'union': return out ? both(a, true, b, true) : either(shapes(a, false, back, space, kit), shapes(b, false, back, space, kit));
    case 'intersect': return out ? either(shapes(a, true, back, space, kit), shapes(b, true, back, space, kit)) : both(a, false, b, false);
    case 'exclude': return out ? either(shapes(a, true, back, space, kit), shapes(b, false, back, space, kit)) : both(a, false, b, true);
    case 'xor': return out
      ? either(both(a, false, b, false), both(a, true, b, true))
      : either(both(a, false, b, true), both(b, false, a, true));
  }
}

/** A number as SVG takes it, as near as 7 significant digits or 2 decimals get: a box keeps its size and place however far or small. */
const fine = (n: number): string => {
  // seven significant digits keep a tiny number, two decimals a huge one: whichever is nearer
  const a = Number(n.toPrecision(7)), b = Math.round(n * 100) / 100;
  return String(Math.abs(a - n) <= Math.abs(b - n) ? a : b);
};

/** The box x0,y0 x1,y1 as a closed path, its corners taken through t. */
function ring(t: Matrix, [x0, y0, x1, y1]: [number, number, number, number]): string {
  const at = (x: number, y: number): string => `${fine(t[0] * x + t[2] * y + t[4])},${fine(t[1] * x + t[3] * y + t[5])}`;
  return `M${at(x0, y0)} L${at(x1, y0)} L${at(x1, y1)} L${at(x0, y1)} Z`;
}
