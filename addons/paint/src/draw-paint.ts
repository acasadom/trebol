// Paint for the draw dialect: what a pen or fill-pen may be beyond one color.
//
//   fill-pen linear primary accent box 0x0 120x40
//   fill-pen radial white 0.2 sky 60x60 50 circle 60x60 50
//
// A gradient is an SVG element in the drawing's defs, which shapes point to by
// id. Ids come from the canvas and are numbered in the order the block makes
// them, so drawing the same block again gives the same ids and the picture
// keeps its shape for a move.

import type { Cell, WordCell } from '../../../src/core/index.ts';
import type { El, Spread } from '../../../src/host/draw.ts';
import type { Kit } from '../../../src/host/draw-ext.ts';
import type { Matrix } from '../../../src/host/draw-matrix.ts';
import type { Host } from '../../../src/host/addons.ts';
import { host } from './paint-host.ts';

// Trebol's, through the host paint is installed into
const svgEl = (...a: Parameters<Host['draw']['svgEl']>): El => host.draw.svgEl(...a);
const bounded = (n: number): number => host.draw.bounded(n);

/** What paint keeps for one drawing, in its kit's store. */
interface Kept {
  /** The filters and clips made so far, by where their shadows and space come from or what the clip says: shapes under the same ones share one. */
  filters: Map<string, string>;
  /** The gradients that run across their shape's box, by url: a straight line needs its own copy. */
  boxed: Map<string, El>;
}

/** A drawing's kit, with what paint keeps for it. */
export type Paint = Kit;

/** What paint keeps for the drawing whose kit this is, made the first time. */
export function kept(kit: Kit): Kept {
  let k = kit.store.get('paint') as Kept | undefined;
  if (k === undefined) {
    k = { filters: new Map(), boxed: new Map() };
    kit.store.set('paint', k);
  }
  return k;
}

/** A shadow a shape casts: how far it falls, how blurred, how much bigger, its color, and whether inside. */
export interface Shadow {
  dx: number;
  dy: number;
  blur: number;
  grow: number;
  /** The color, and how much of it shows, 0 to 1: off shows none of black. */
  color: string;
  shown: number;
  inset: boolean;
}

export const SHADOW_FORM = 'shadow offset [blur] [spread] [color [percent]] [inset], or shadow off';

export const GRADIENT_FORMS = {
  linear: 'linear color [offset] color [offset] ... [start end] [pad | repeat | reflect]',
  radial: 'radial color [offset] color [offset] ... [center radius [focal]] [pad | repeat | reflect]',
};

const word = (c: Cell | undefined): string | null => host.core.word(c as Cell);
const num = (c: Cell | undefined): number | null => host.core.number(c as Cell);

/** The color the word at i names, null for off, undefined when it names none or is the command text. */
function colorAt(d: Cell[], i: number): string | null | undefined {
  const w = word(d[i]);
  // text is a color and a command: followed by a point and a string, it is the command
  if (w === null || (w === 'text' && d[i + 1]?.t === host.core.K.Pair && d[i + 2]?.t === host.core.K.String)) return undefined;
  return host.draw.color(w);
}

/** Whether the word after a pen or fill-pen starts a gradient rather than naming a color. */
export const isGradient = (w: string | null): boolean => w === 'linear' || w === 'radial' || w === 'diamond';

/**
 * Reads a gradient from d at i, the word linear or radial first, adds it to the drawing's defs and gives
 * the paint that points to it, and where reading stopped.
 */
export function readGradient(d: Cell[], at: number, spread: Spread, paint: Paint): { url: string; i: number } {
  let i = at;
  const kind = word(d[i++]);
  if (kind === 'diamond') {
    throw new host.draw.DrawError('draw: SVG has no diamond gradient; use linear or radial');
  }
  const form = GRADIENT_FORMS[kind as 'linear' | 'radial'];
  const fail = (): never => {
    throw new host.draw.DrawError(`draw: a gradient is written ${form}`);
  };
  // the colors, each maybe seen through and maybe with where it stands, 0 to 1
  // each color as itself and how much of it shows: a stop's color never mixes with transparent, which SVG
  // would blend through black
  const colors: Array<{ color: string | null; shown: number }> = [];
  const offsets: Array<number | null> = [];
  for (;;) {
    const color = colorAt(d, i);
    if (color === undefined) break;
    i++;
    const part = d[i];
    let shown = color === null ? 0 : 1;
    if (part !== undefined && part.t === host.core.K.Percent) {
      if (color !== null) shown = Math.max(0, Math.min(1, part.v));
      i++;
    }
    colors.push({ color, shown });
    const o = num(d[i]);
    if (o !== null) i++;
    offsets.push(o === null ? null : Math.max(0, Math.min(1, o)));
  }
  if (colors.length < 2) {
    const next = word(d[i]);
    if (next !== null && !host.draw.isCommand(next)) throw new host.draw.DrawError(`draw: ${host.core.spell((d[i] as WordCell).sym)} is not a color: ${form}`);
  }
  if (colors.length < 2) throw new host.draw.DrawError(`draw: a gradient takes two colors or more: ${form}`);
  const point = (): [number, number] | null => {
    const c = d[i];
    if (c === undefined || c.t !== host.core.K.Pair) return null;
    i++;
    return [bounded(c.x) * spread.x, bounded(c.y) * spread.y];
  };
  const a: Record<string, string | number> = { id: `${paint.ids}-${++paint.count}` };
  const start = point();
  if (start !== null) {
    a['gradientUnits'] = 'userSpaceOnUse';
    if (kind === 'linear') {
      const end = point() ?? fail();
      Object.assign(a, { x1: start[0], y1: start[1], x2: end[0], y2: end[1] });
    } else {
      const r = num(d[i]) ?? fail();
      if (r < 0) throw new host.draw.DrawError(`draw: a gradient's radius is 0 or more: ${form}`);
      i++;
      Object.assign(a, { cx: start[0], cy: start[1], r });
      const focal = point();
      if (focal !== null) Object.assign(a, { fx: focal[0], fy: focal[1] });
    }
  }
  const how = word(d[i]);
  if (how === 'pad' || how === 'repeat' || how === 'reflect') {
    i++;
    if (how !== 'pad') a['spreadMethod'] = how;
  }
  const at01 = evenly(offsets);
  // off takes the color beside it, the one before or else the one after, showing none of it
  const near = (k: number): string => {
    for (let j = k - 1; j >= 0; j--) if (colors[j]!.color !== null) return colors[j]!.color!;
    for (let j = k + 1; j < colors.length; j++) if (colors[j]!.color !== null) return colors[j]!.color!;
    return 'black';
  };
  const stops = colors.map((c, k) => svgEl('stop', {
    offset: String(Math.round(at01[k]! * 1e4) / 1e4),
    'stop-color': c.color ?? near(k),
    'stop-opacity': String(Math.round(c.shown * 1e4) / 1e4),
  }));
  const g = svgEl(kind === 'linear' ? 'linearGradient' : 'radialGradient', a, stops);
  paint.defs.push(g);
  const url = `url(#${a['id']})`;
  if (start === null) kept(paint).boxed.set(url, g);
  return { url, i };
}

/**
 * The pen of a shape drawn through these points (or with this box). A gradient across the shape's box is not
 * painted at all on a box with no width or no height, as a straight flat or upright line has: such a shape
 * gets a copy of it laid across its own box, as wide as the line is thick where the box has no size. Every
 * other shape gets a copy too, across its box as the browser measures it, so a shape that turns from flat to
 * sloped keeps the same parts and moves there.
 */
export function penOnLine(pen: string | null, ps: Array<[number, number]>, width: number, kit: Paint): string | null {
  const g = pen === null ? undefined : kept(kit).boxed.get(pen);
  if (g === undefined || ps.length === 0) return pen;
  // a loop, as spreading a hundred thousand points into Math.min overflows the stack
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  // on the numbers the picture shows, to 2 decimals: a line flatter than that is drawn flat
  for (const [px, py] of ps) {
    const x = Math.round(px * 100) / 100, y = Math.round(py * 100) / 100;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const flat = !(x1 > x0 && y1 > y0);
  const half = Math.max(width, 1) / 2;
  if (x1 === x0) { x0 -= half; x1 += half; }
  if (y1 === y0) { y0 -= half; y1 += half; }
  const key = JSON.stringify(flat ? ['line', pen, x0, x1, y0, y1] : ['line', pen]);
  const made = kept(kit).filters.get(key);
  if (made !== undefined) return made;
  const id = `${kit.ids}-${++kit.count}`;
  // the same attributes either way, so that one becomes the other as a drawing moves: across the box for
  // linear, from its middle for radial, as objectBoundingBox has it
  const at: Record<string, string | number> = !flat
    ? (g.tag === 'linearGradient' ? { gradientUnits: 'objectBoundingBox', x1: 0, y1: 0, x2: 1, y2: 0 } : { gradientUnits: 'objectBoundingBox', cx: 0.5, cy: 0.5, r: 0.5 })
    : g.tag === 'linearGradient'
      ? { gradientUnits: 'userSpaceOnUse', x1: x0, y1: y0, x2: x1, y2: y0 }
      : { gradientUnits: 'userSpaceOnUse', cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 };
  const copy: Record<string, string | number> = { ...g.attrs, id, ...at };
  kit.defs.push(svgEl(g.tag, copy, g.kids.map(k => ({ ...k, attrs: { ...k.attrs } }))));
  const url = `url(#${id})`;
  kept(kit).filters.set(key, url);
  return url;
}

/**
 * Where each color of a gradient stands: the ones given where they say, the first left out at 0, the last at 1,
 * and those between spread evenly between the ones around them, as CSS does.
 */
export function evenly(given: Array<number | null>): number[] {
  const out = given.slice();
  const n = out.length;
  if (out[0] === null) out[0] = 0;
  if (out[n - 1] === null) out[n - 1] = 1;
  // never before one ahead of it
  let last = out[0]!;
  for (let k = 1; k < n; k++) {
    if (out[k] === null) continue;
    if (out[k]! < last) out[k] = last;
    last = out[k]!;
  }
  for (let k = 1; k < n; k++) {
    if (out[k] !== null) continue;
    let j = k;
    while (out[j] === null) j++;
    const from = out[k - 1]!;
    const to = out[j]!;
    for (let m = k; m < j; m++) out[m] = from + ((to - from) * (m - k + 1)) / (j - k + 1);
  }
  return out as number[];
}

/** Reads what follows the word shadow at i: a shadow, or null for off, and where reading stopped. */
export function readShadow(d: Cell[], at: number): { shadow: Shadow | null; i: number } {
  let i = at;
  if (word(d[i]) === 'off') return { shadow: null, i: i + 1 };
  const off = d[i];
  if (off === undefined || off.t !== host.core.K.Pair) throw new host.draw.DrawError(`draw: shadow is written ${SHADOW_FORM}`);
  i++;
  const blur = num(d[i]);
  if (blur !== null) i++;
  const grow = blur === null ? null : num(d[i]);
  if (grow !== null) i++;
  // black, a third of it showing, as a shadow on a page: the theme's shadows are drawn the same way.
  // How much shows is its own number, as on a gradient's colors, so a shadow that changes color never
  // blends through gray.
  let color = 'var(--tb-c-black)';
  let shown = 1 / 3;
  const c = colorAt(d, i);
  if (c !== undefined) {
    i++;
    color = c ?? color;
    shown = c === null ? 0 : 1;
    const part = d[i];
    if (part !== undefined && part.t === host.core.K.Percent) {
      if (c !== null) shown = Math.max(0, Math.min(1, part.v));
      i++;
    }
  }
  const inset = word(d[i]) === 'inset';
  if (inset) i++;
  return { shadow: { dx: bounded(off.x), dy: bounded(off.y), blur: Math.max(0, Math.min(470, blur ?? 0)), grow: Math.max(-470, Math.min(470, grow ?? 0)), color, shown: Math.round(shown * 1e4) / 1e4, inset }, i };
}

/**
 * The filter that casts these shadows, as a paint url: made the first time a shape casts them, the same one
 * for every shape after it under the same shadow command and transform, `from`. The shadows under the shape come first in the list, the first on top, then the shape, then the
 * inset ones over it, as CSS stacks a box's shadows.
 */
export function shadowFilter(shadows: Shadow[], m: Matrix, from: string, kit: Paint): string {
  const key = `shadow ${from}`;
  const made = kept(kit).filters.get(key);
  if (made !== undefined) return made;
  const region = shadowRoom(m, kit.view);
  const id = `${kit.ids}-${++kit.count}`;
  const steps: El[] = [];
  const under: string[] = [];
  const over: string[] = [];
  shadows.forEach((sh, k) => {
    const n = k + 1;
    const grow = { operator: sh.grow < 0 ? 'erode' : 'dilate', radius: Math.abs(sh.grow) };
    if (sh.inset) {
      // what is outside the shape, grown in, blurred, moved, colored, and kept only where the shape is
      steps.push(svgEl('feFlood', { 'flood-color': 'black', result: `f${n}` }));
      steps.push(svgEl('feComposite', { in: `f${n}`, in2: 'SourceAlpha', operator: 'out', result: `v${n}` }));
      steps.push(svgEl('feMorphology', { in: `v${n}`, ...grow, result: `m${n}` }));
    } else {
      steps.push(svgEl('feMorphology', { in: 'SourceAlpha', ...grow, result: `m${n}` }));
    }
    // Red's blur is a distance; SVG's is the spread of a bell curve, about half of it
    steps.push(svgEl('feGaussianBlur', { in: `m${n}`, stdDeviation: sh.blur / 1.88, result: `b${n}` }));
    steps.push(svgEl('feOffset', { in: `b${n}`, dx: sh.dx, dy: sh.dy, result: `o${n}` }));
    steps.push(svgEl('feFlood', { 'flood-color': sh.color, 'flood-opacity': String(sh.shown), result: `c${n}` }));
    steps.push(svgEl('feComposite', { in: `c${n}`, in2: `o${n}`, operator: 'in', result: sh.inset ? `i${n}` : `s${n}` }));
    if (sh.inset) steps.push(svgEl('feComposite', { in: `i${n}`, in2: 'SourceAlpha', operator: 'in', result: `s${n}` }));
    (sh.inset ? over : under).unshift(`s${n}`);
  });
  steps.push(svgEl('feMerge', {}, [...under, 'SourceGraphic', ...over].map(r => svgEl('feMergeNode', { in: r }))));
  kit.defs.push(svgEl('filter', { id, filterUnits: 'userSpaceOnUse', ...region }, steps));
  const url = `url(#${id})`;
  kept(kit).filters.set(key, url);
  return url;
}

/**
 * Where a filter may paint, in the space of the shapes it is on: the canvas and as much again on each side, for
 * what falls outside a shape and for a line, which has no height. The canvas seen from that space, so a shape
 * drawn small, moved or turned still casts its shadow across all of it. With no size known, the canvas's own,
 * as parts of it, which hold while nothing is scaled or moved.
 */
function shadowRoom(m: Matrix, view: [number, number] | null): Record<string, string | number> {
  if (view === null) return { x: '-100%', y: '-100%', width: '300%', height: '300%' };
  const [w, h] = view;
  const back = host.draw.matrix.inverse(m);
  const corners = [[-w, -h], [2 * w, -h], [2 * w, 2 * h], [-w, 2 * h]].map(([x, y]) =>
    [back[0] * x! + back[2] * y! + back[4], back[1] * x! + back[3] * y! + back[5]] as const);
  const xs = corners.map(c => c[0]);
  const ys = corners.map(c => c[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
