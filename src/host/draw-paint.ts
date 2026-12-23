// Paint for the draw dialect: what a pen or fill-pen may be beyond one color.
//
//   fill-pen linear primary accent box 0x0 120x40
//   fill-pen radial white 0.2 sky 60x60 50 circle 60x60 50
//
// A gradient is an SVG element in the drawing's defs, which shapes point to by
// id. Ids come from the canvas and are numbered in the order the block makes
// them, so drawing the same block again gives the same ids and the picture
// keeps its shape for a move.

import { K, I64, spell, type Cell, type WordCell } from '../core/index.ts';
import { svgEl, drawColor, DrawError, DRAW_COMMANDS, type El, type Spread } from './draw.ts';

/** What a drawing paints with beyond plain colors: the defs it makes, and how it names them. */
export interface Paint {
  defs: El[];
  ids: string;
  count: number;
}

export const GRADIENT_FORMS = {
  linear: 'linear color [offset] color [offset] ... [start end] [pad | repeat | reflect]',
  radial: 'radial color [offset] color [offset] ... [center radius [focal]] [pad | repeat | reflect]',
};

const word = (c: Cell | undefined): string | null =>
  c !== undefined && (c.t === K.Word || c.t === K.LitWord) ? spell((c as WordCell).sym).toLowerCase() : null;
const num = (c: Cell | undefined): number | null =>
  c === undefined ? null : c.t === K.Integer ? I64.toNumber(c.v) : c.t === K.Decimal ? c.v : null;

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
    throw new DrawError('draw: SVG has no diamond gradient; use linear or radial');
  }
  const form = GRADIENT_FORMS[kind as 'linear' | 'radial'];
  const fail = (): never => {
    throw new DrawError(`draw: a gradient is written ${form}`);
  };
  // the colors, each maybe seen through and maybe with where it stands, 0 to 1
  // each color as itself and how much of it shows: a stop's color never mixes with transparent, which SVG
  // would blend through black
  const colors: Array<{ color: string | null; shown: number }> = [];
  const offsets: Array<number | null> = [];
  for (;;) {
    const w = word(d[i]);
    const color = w === null ? undefined : drawColor(w);
    if (color === undefined) break;
    // text is a color and a command: followed by a point and a string, it is the command
    if (w === 'text' && d[i + 1]?.t === K.Pair && d[i + 2]?.t === K.String) break;
    i++;
    const part = d[i];
    let shown = color === null ? 0 : 1;
    if (part !== undefined && part.t === K.Percent) {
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
    if (next !== null && !Object.hasOwn(DRAW_COMMANDS, next)) throw new DrawError(`draw: ${spell((d[i] as WordCell).sym)} is not a color: ${form}`);
  }
  if (colors.length < 2) throw new DrawError(`draw: a gradient takes two colors or more: ${form}`);
  const point = (): [number, number] | null => {
    const c = d[i];
    if (c === undefined || c.t !== K.Pair) return null;
    i++;
    return [c.x * spread.x, c.y * spread.y];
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
      if (r < 0) throw new DrawError(`draw: a gradient's radius is 0 or more: ${form}`);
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
  paint.defs.push(svgEl(kind === 'linear' ? 'linearGradient' : 'radialGradient', a, stops));
  return { url: `url(#${a['id']})`, i };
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
