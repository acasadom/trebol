// A drawing that changes into one of the same shape moves there: its numbers and
// pairs run from the old to the new, its colors blend. "The same shape" means the
// same commands in the same order, with only their numbers, colors and texts
// changed, so each element of the old picture has one in the new to become.
// This module knows nothing of the DOM or of time: it gives the picture at a
// part of the way, and the browser host draws it at each frame.

import { K, I64, block, decimal, pair, percent, spell, type Cell, type BlockCell, type WordCell } from '../core/index.ts';
import { drawSvg, type El, type Spread } from './draw.ts';

const isNumber = (c: Cell): boolean => c.t === K.Integer || c.t === K.Decimal;
const toNumber = (c: Cell): number => (c.t === K.Integer ? I64.toNumber(c.v) : (c as { v: number }).v);

/**
 * Whether two draw blocks are alike: as long, and each value of the kind of the
 * other's (any number for a number, any word for a word, any text for a text),
 * their inner blocks alike in turn.
 */
export function alike(a: Cell, b: Cell): boolean {
  if (a.t !== K.Block || b.t !== K.Block) return false;
  const x = a as BlockCell;
  const y = b as BlockCell;
  const n = x.s.data.length - x.i;
  if (n !== y.s.data.length - y.i) return false;
  for (let k = 0; k < n; k++) {
    const p = x.s.data[x.i + k]!;
    const q = y.s.data[y.i + k]!;
    if (isNumber(p) && isNumber(q)) continue;
    if (p.t !== q.t) return false;
    if (p.t === K.Block && !alike(p, q)) return false;
  }
  return true;
}

const isCrop = (c: Cell): boolean => c.t === K.Word && spell((c as WordCell).sym).toLowerCase() === 'crop';

/**
 * The draw block part of the way from a to b, two alike blocks: numbers, pairs and percents between, the rest b's.
 * The part of a picture `crop` cuts is b's at once, as another file is: a strip of icons never slides from one to the next.
 */
export function between(a: BlockCell, b: BlockCell, part: number): BlockCell {
  const out: Cell[] = [];
  const n = b.s.data.length - b.i;
  let cut = 0;
  for (let k = 0; k < n; k++) {
    const p = a.s.data[a.i + k]!;
    const q = b.s.data[b.i + k]!;
    if (cut > 0) {
      cut--;
      out.push(q);
    } else if (isCrop(q)) {
      cut = 2;
      out.push(q);
    } else if (isNumber(p) && isNumber(q)) {
      const from = toNumber(p);
      const to = toNumber(q);
      out.push(from === to ? q : decimal(from + (to - from) * part));
    } else if (p.t === K.Pair && q.t === K.Pair) {
      out.push(p.x === q.x && p.y === q.y ? q : pair(p.x + (q.x - p.x) * part, p.y + (q.y - p.y) * part));
    } else if (p.t === K.Percent && q.t === K.Percent) {
      out.push(p.v === q.v ? q : percent(p.v + (q.v - p.v) * part));
    } else if (p.t === K.Block && q.t === K.Block) {
      out.push(between(p as BlockCell, q as BlockCell, part));
    } else {
      out.push(q);
    }
  }
  return block(out);
}

/**
 * Whether two pictures have the same elements in the same places, each with the same attributes. How many
 * gradients their defs hold may differ: every picture of a move is drawn whole, its shapes pointing into its
 * own defs, and how many a drawing needs can hang on its numbers (a flat line needs its own). Clips and
 * shadows must be alike.
 */
export function sameShape(a: El[], b: El[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) {
    const p = a[k]!;
    const q = b[k]!;
    if (p.tag === 'defs' && q.tag === 'defs') {
      if (!sameShape(p.kids.filter(e => !GRADIENTS.has(e.tag)), q.kids.filter(e => !GRADIENTS.has(e.tag)))) return false;
      continue;
    }
    if (p.tag !== q.tag || !sameKeys(p.attrs, q.attrs) || !sameShape(p.kids, q.kids)) return false;
  }
  return true;
}

const GRADIENTS = new Set(['linearGradient', 'radialGradient']);

/** Whether two defs hold the same parts, inside too, so that each stands where the other does. */
function sameDefs(a: El[], b: El[]): boolean {
  return a.length === b.length && a.every((p, k) => p.tag === b[k]!.tag && sameKeys(p.attrs, b[k]!.attrs) && sameDefs(p.kids, b[k]!.kids));
}

function sameKeys(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every(k => k in b);
}

const COLORS = ['fill', 'stroke', 'stop-color', 'flood-color'];

/** The attribute that says how much of a color shows, for those that have their own. */
const OPACITY: Record<string, string | undefined> = { 'stop-color': 'stop-opacity', 'flood-color': 'flood-opacity' };

/** A color as it blends: none is a color that shows nothing, so a shape fades in or out. */
const blendable = (c: string): string => (c === 'none' ? 'transparent' : c);

/**
 * Gives the colors of a picture part of the way from the picture `from` (what shows when
 * the move starts) to `to`: a fill or stroke that changed is the two blended, as much of
 * the new as the part says; one that was or becomes none fades. The picture given is changed and given back.
 */
export function blendColors(frame: El[], from: El[], to: El[], part: number): El[] {
  for (let k = 0; k < frame.length; k++) {
    const f = frame[k]!;
    const a = from[k]!;
    const b = to[k]!;
    // defs that do not hold the same parts are other gradients: the picture's own stand, colors and all
    if (f.tag === 'defs' && !(sameDefs(f.kids, a.kids) && sameDefs(f.kids, b.kids))) continue;
    for (const c of COLORS) {
      const x = a.attrs[c];
      const y = b.attrs[c];
      if (x === undefined || y === undefined || x === y) continue;
      // a color that shows none of itself takes the other's, so it fades in or out and never runs through it
      const seen = OPACITY[c];
      if (seen !== undefined && a.attrs[seen] === '0') { f.attrs[c] = y; continue; }
      if (seen !== undefined && b.attrs[seen] === '0') { f.attrs[c] = x; continue; }
      // one gradient for another: the picture's own, as its defs have it (the two may be numbered apart); a
      // gradient does not blend with a color: one takes the other's place halfway
      if (x.startsWith('url(') && y.startsWith('url(')) continue;
      if (x.startsWith('url(') || y.startsWith('url(')) f.attrs[c] = part < 0.5 ? x : y;
      else f.attrs[c] = part >= 1 ? y : `color-mix(in oklch, ${blendable(y)} ${Math.round(part * 1000) / 10}%, ${blendable(x)})`;
    }
    // how much shows runs between too: a color that was off has no number in the block to run from
    for (const o of Object.values(OPACITY)) {
      const x = a.attrs[o!];
      const y = b.attrs[o!];
      if (x === undefined || y === undefined || x === y) continue;
      f.attrs[o!] = part >= 1 ? y : String(Math.round((Number(x) + (Number(y) - Number(x)) * part) * 1e4) / 1e4);
    }
    blendColors(f.kids, a.kids, b.kids, part);
  }
  return frame;
}

/** A drawing moving from one picture to another of the same shape. */
export interface Tween {
  /** The block that shows when it starts, and its picture. */
  from: BlockCell;
  fromEls: El[];
  /** The block it goes to, and its picture. */
  to: BlockCell;
  toEls: El[];
  spread: Spread;
  /** What the ids of its gradients start with. */
  ids: string;
}

/**
 * The move from what shows to a new draw block, or null when the new one is not of the
 * same shape (then it is drawn at once). What shows is a block and its picture: the last
 * drawn, or where a move under way has got to.
 */
export function tweenTo(shown: Cell, shownEls: El[], next: Cell, spread: Spread, ids = 'tb-draw'): Tween | null {
  if (!alike(shown, next)) return null;
  const { kids, error } = drawSvg(next, spread, ids);
  if (error !== null || !sameShape(shownEls, kids)) return null;
  return { from: shown as BlockCell, fromEls: shownEls, to: next as BlockCell, toEls: kids, spread, ids };
}

/** The block and picture of a move part of the way, 0 to 1. */
export function tweenAt(t: Tween, part: number): { block: BlockCell; els: El[] } {
  if (part >= 1) return { block: t.to, els: t.toEls };
  const b = between(t.from, t.to, part);
  const { kids, error } = drawSvg(b, t.spread, t.ids);
  // a picture part of the way that cannot be drawn, or comes out of another shape: the new one at once
  if (error !== null || !sameShape(kids, t.toEls)) return { block: t.to, els: t.toEls };
  return { block: b, els: blendColors(kids, t.fromEls, t.toEls, part) };
}
