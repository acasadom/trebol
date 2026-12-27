// The draw dialect: a block of drawing commands, as in Red, drawn as SVG.
//
//   canvas 120x120 [fill-pen primary circle 60x60 50 pen text line 30x60 90x60]
//
// Coordinates are in the canvas's own space (its extent); the SVG scales to
// the room it gets. Colors are the theme's roles or Red's color words, which
// the theme works out for light and dark (`--tb-c-red` and so on), never RGB.
// This module builds a tree of plain elements and knows nothing of the DOM,
// so the tests run it in Node; the browser host turns the tree into nodes.

import { K, I64, spell, text, type Cell, type BlockCell, type WordCell, type StringCell } from '../core/index.ts';
import { arcExtent, curveExtent } from './draw-extent.ts';
import { times, translated, rotated, scaled, IDENTITY, type Matrix } from './draw-matrix.ts';
import { commands, pens, strokes, shades, isCommand, drawForm, type Kit, type At, type ExtState } from './draw-ext.ts';

export { isCommand, drawForm, drawCommands, extendDraw } from './draw-ext.ts';

/** An SVG element to make: its tag, attributes, children and text. */
export interface El {
  tag: string;
  attrs: Record<string, string>;
  kids: El[];
  text?: string;
}

export const svgEl = (tag: string, attrs: Record<string, string | number> = {}, kids: El[] = [], txt?: string): El => {
  const a: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) a[k] = typeof v === 'number' ? round(v) : v;
  return txt === undefined ? { tag, attrs: a, kids } : { tag, attrs: a, kids, text: txt };
};

const round = (n: number): string => {
  // past 1e306 a hundred times n is no number: such a number has no decimals to round
  const r = Math.round(n * 100) / 100;
  return String(Number.isFinite(r) ? r : n);
};

/** A number of a drawing as it is drawn: one past 1e15 either way counts as 1e15, so every sum of them stays a number. */
export const bounded = (n: number): number => Math.max(-1e15, Math.min(1e15, n));
/** A factor as near as 7 significant digits or 2 decimals get: a scale of 0.001 stays one, never 0. */
const fine = (n: number): string => {
  // seven significant digits keep a tiny number, two decimals a huge one: whichever is nearer
  const a = Number(n.toPrecision(7)), b = Math.round(n * 100) / 100;
  return String(Math.abs(a - n) <= Math.abs(b - n) ? a : b);
};

/**
 * A side of a box or a radius of an ellipse, never quite 0 once rounded to the 2 decimals a picture shows: SVG
 * paints nothing of a rect or an ellipse with no width or no height, where its pen still draws a line, as Red
 * draws it. With no pen there is no line, and nothing of it is drawn.
 */
export const thin = (n: number, pen: string | null): number => (pen !== null && Math.round(n * 100) === 0 ? 0.01 : n);

/** Theme roles a drawing may use as colors. */
export const DRAW_ROLES = ['primary', 'accent', 'danger', 'success', 'warning', 'muted', 'text', 'border', 'border-strong', 'surface', 'raised', 'bg'] as const;

/**
 * Red's color words Trebol knows, as OKLCH hue and chroma with a lightness for
 * light and one for dark mode, so each one reads on the background of either.
 * black and white stay what they say in both.
 */
export const DRAW_COLORS: Record<string, { h: number; c: number; light: number; dark: number }> = {
  red: { h: 27, c: 0.2, light: 0.58, dark: 0.7 },
  maroon: { h: 15, c: 0.13, light: 0.38, dark: 0.58 },
  orange: { h: 55, c: 0.17, light: 0.68, dark: 0.76 },
  brown: { h: 50, c: 0.1, light: 0.45, dark: 0.62 },
  gold: { h: 85, c: 0.15, light: 0.76, dark: 0.8 },
  yellow: { h: 100, c: 0.17, light: 0.86, dark: 0.88 },
  olive: { h: 115, c: 0.12, light: 0.5, dark: 0.68 },
  green: { h: 145, c: 0.17, light: 0.6, dark: 0.74 },
  teal: { h: 185, c: 0.11, light: 0.58, dark: 0.72 },
  aqua: { h: 195, c: 0.12, light: 0.78, dark: 0.82 },
  cyan: { h: 210, c: 0.12, light: 0.72, dark: 0.8 },
  sky: { h: 235, c: 0.1, light: 0.75, dark: 0.8 },
  blue: { h: 260, c: 0.19, light: 0.55, dark: 0.7 },
  navy: { h: 265, c: 0.14, light: 0.32, dark: 0.55 },
  violet: { h: 290, c: 0.15, light: 0.62, dark: 0.75 },
  purple: { h: 305, c: 0.18, light: 0.5, dark: 0.68 },
  magenta: { h: 330, c: 0.24, light: 0.6, dark: 0.72 },
  pink: { h: 350, c: 0.13, light: 0.75, dark: 0.8 },
  silver: { h: 0, c: 0, light: 0.8, dark: 0.75 },
  gray: { h: 0, c: 0, light: 0.6, dark: 0.62 },
  black: { h: 0, c: 0, light: 0.15, dark: 0.15 },
  white: { h: 0, c: 0, light: 1, dark: 1 },
};

interface State {
  pen: string | null;
  fill: string | null;
  width: number;
  cap: string;
  join: string;
  size: number;
  bold: boolean;
  italic: boolean;
  /** Add-ons' slots, by a key each chooses: set to new values, never changed in place. */
  ext: Record<string, unknown>;
  /** Where the space shapes are drawn in sits on the canvas. */
  m: Matrix;
  /**
   * Which transform the space comes from, numbered in the order the block runs them. A number, not a value,
   * so two drawings of the same shape make the same defs whatever their transforms say, and one moves into
   * the other.
   */
  space: number;
}

const START: State = { pen: 'var(--tb-text)', fill: null, width: 1, cap: 'butt', join: 'miter', size: 15, bold: false, italic: false, ext: {}, m: IDENTITY, space: 0 };

/** A color word as CSS; null for off, undefined when it is no color. */
export function drawColor(w: string): string | null | undefined {
  if (w === 'off' || w === 'none' || w === 'transparent') return null;
  if ((DRAW_ROLES as readonly string[]).includes(w)) return `var(--tb-${w})`;
  if (Object.hasOwn(DRAW_COLORS, w)) return `var(--tb-c-${w})`;
  return undefined;
}

/** A color as CSS seen through: the given part of it, 0 to 1, over what is under it. */
export function seeThrough(color: string, part: number): string {
  const p = Math.max(0, Math.min(1, part));
  return p >= 1 ? color : `color-mix(in oklch, ${color} ${round(p * 100)}%, transparent)`;
}

export class DrawError extends Error {}

/**
 * Runs what an add-on gives (a command's read, a pen kind, a hook): anything it throws that is no DrawError is
 * the drawing's error, named by the command drawing, so a bug in an add-on never takes the page's render down.
 */
/** Whether a position an add-on gives is a whole number from `least` to `most`. */
const within = (n: unknown, least: number, most: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= least && n <= most;

function addOn<T>(cmd: string, f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof DrawError) throw e;
    let says: string;
    try {
      says = e instanceof Error ? e.message : String(e);
    } catch {
      says = 'it failed';
    }
    throw new DrawError(`draw: ${cmd}: ${says}`);
  }
}

/**
 * How far a stretched drawing spreads its points: x and y times the canvas's own space. Only where things are
 * spreads; sizes (radii, widths of lines, text) stay what they say.
 */
export interface Spread {
  x: number;
  y: number;
  /** The canvas's own width and height, when known: how far a shadow may fall from a shape drawn small. */
  view?: [number, number];
}

/**
 * The SVG elements of a draw block, and what was wrong with it, if anything. Drawing stops at the first error.
 * What shapes paint with (gradients) comes first, in a defs, with ids made from `ids`: one per canvas on a page.
 */
export function drawSvg(block: Cell, spread: Spread = { x: 1, y: 1 }, ids = 'tb-draw'): { kids: El[]; error: string | null } {
  const out: El[] = [];
  if (block.t !== K.Block) return { kids: out, error: block.t === K.None ? null : 'draw takes a block' };
  const paint: Kit = { defs: [], ids, count: 0, view: spread.view ?? null, marks: 0, store: new Map() };
  let error: string | null = null;
  try {
    run(block as BlockCell, { ...START, ext: {} }, out, spread, paint);
  } catch (e) {
    if (!(e instanceof DrawError)) throw e;
    error = e.message;
  }
  if (paint.defs.length > 0) out.unshift(svgEl('defs', {}, paint.defs));
  return { kids: out, error };
}

function run(b: BlockCell, st: State, out: El[], spread: Spread, kit: Kit): void {
  const d = b.s.data;
  let i = b.i;
  let into = out;
  const word = (c: Cell | undefined): string | null =>
    c !== undefined && (c.t === K.Word || c.t === K.LitWord) ? spell((c as WordCell).sym).toLowerCase() : null;
  const num = (c: Cell | undefined): number | null =>
    c === undefined ? null : c.t === K.Integer ? bounded(I64.toNumber(c.v)) : c.t === K.Decimal ? bounded(c.v) : null;
  const fail = (cmd: string): never => {
    throw new DrawError(`draw: ${cmd} is written ${drawForm(cmd)}`);
  };
  // a pair that says where something is: spread when the drawing is stretched
  const point = (cmd: string): [number, number] => {
    const c = d[i];
    if (c === undefined || c.t !== K.Pair) return fail(cmd);
    i++;
    return [bounded(c.x) * spread.x, bounded(c.y) * spread.y];
  };
  const optPoint = (): [number, number] | null => {
    const c = d[i];
    if (c === undefined || c.t !== K.Pair) return null;
    i++;
    return [bounded(c.x) * spread.x, bounded(c.y) * spread.y];
  };
  // a pair that says how big something is: never spread
  const size = (cmd: string): [number, number] => {
    const c = d[i];
    if (c === undefined || c.t !== K.Pair) return fail(cmd);
    i++;
    return [bounded(c.x), bounded(c.y)];
  };
  const number = (cmd: string): number => {
    const n = num(d[i]);
    if (n === null) return fail(cmd);
    i++;
    return n;
  };
  const optNumber = (): number | null => {
    const n = num(d[i]);
    if (n !== null) i++;
    return n;
  };
  const points = (cmd: string, least: number): Array<[number, number]> => {
    const ps: Array<[number, number]> = [];
    for (let p = optPoint(); p !== null; p = optPoint()) ps.push(p);
    if (ps.length < least) fail(cmd);
    return ps;
  };
  // the command being drawn, to name it when an add-on's hook fails
  let drawing = '';
  // what add-ons put on everything drawn (shadows, clips)
  // what add-ons see of the state in force: their slots (live: a command sets them) and the transform, never
  // the pens and lines, which only the dialect's own commands set
  const view = (): ExtState => Object.freeze({ ext: st.ext, m: st.m, space: st.space });
  const shade = (a: Record<string, string | number>): Record<string, string | number> => {
    const seen = view();
    for (const h of shades) addOn(drawing, () => h(a, seen, kit));
    return a;
  };
  // the pen of a shape drawn through these points, as add-ons make it (a gradient laid across the shape)
  const penOf = (ps: Array<[number, number]>): string => {
    for (const h of strokes) {
      const p = addOn(drawing, () => h(st.pen, ps, st.width, kit));
      if (p !== undefined && p !== null && typeof p !== 'string') {
        throw new DrawError(`draw: ${drawing}: the stroke hook gives ${String(p)}, not a pen`);
      }
      if (p !== undefined) return p ?? 'none';
    }
    return st.pen ?? 'none';
  };
  const paint = (closed: boolean): Record<string, string | number> => shade({
    fill: closed && st.fill !== null ? st.fill : 'none',
    stroke: st.pen ?? 'none',
    'stroke-width': st.width,
    'stroke-linecap': st.cap,
    'stroke-linejoin': st.join,
  });
  const pts = (ps: Array<[number, number]>): string => ps.map(([x, y]) => `${round(x)},${round(y)}`).join(' ');

  // a set-word names the shape of the command after it, as in Red: the pointer says which shape it is on
  let name: string | null = null;
  while (i < d.length) {
    const c = d[i]!;
    if (c.t === K.SetWord) {
      name = spell((c as WordCell).sym).toLowerCase();
      i++;
      if (i >= d.length) throw new DrawError(`draw: ${name}: names the command after it, and none comes`);
      continue;
    }
    const cmd = word(c);
    if (cmd === null || !isCommand(cmd)) {
      throw new DrawError(cmd === null ? `draw: a command was expected, not ${kindOf(c)}` : `draw: unknown command ${cmd}`);
    }
    i++;
    drawing = cmd;
    const target = into;
    const from = into.length;
    switch (cmd) {
      case 'pen': case 'fill-pen': {
        const w = word(d[i]);
        const kind = w === null ? undefined : pens.find(p => p.names.includes(w));
        if (kind !== undefined) {
          const g = addOn(cmd, () => kind.read(d, i, spread, kit));
          if (g === null || typeof g !== 'object' || typeof g.url !== 'string' || !within(g.i, i + 1, d.length)) fail(cmd);
          i = g.i;
          if (cmd === 'pen') st.pen = g.url;
          else st.fill = g.url;
          break;
        }
        const color = w === null ? undefined : drawColor(w);
        if (color === undefined) {
          const named = w === null ? '' : `${spell((d[i] as WordCell).sym)} is not a color; `;
          const more = pens.map(p => `, or ${p.says}`).join('');
          throw new DrawError(`draw: ${named}${cmd} takes a role (${DRAW_ROLES.join(' ')}), a color (${Object.keys(DRAW_COLORS).join(' ')})${more === '' ? ', or off' : `, off${more}`}`);
        }
        i++;
        // a percent after the color: that much of it, the rest of what is under it showing through
        const part = d[i];
        const shown = part !== undefined && part.t === K.Percent && color !== null ? seeThrough(color, part.v) : color;
        if (part !== undefined && part.t === K.Percent) i++;
        if (cmd === 'pen') st.pen = shown;
        else st.fill = shown;
        break;
      }
      case 'line-width': st.width = Math.max(0, number(cmd)); break;
      case 'line-cap': {
        const w = word(d[i]);
        if (w !== 'flat' && w !== 'square' && w !== 'round') fail(cmd);
        i++;
        st.cap = w === 'flat' ? 'butt' : w!;
        break;
      }
      case 'line-join': {
        const w = word(d[i]);
        if (w !== 'miter' && w !== 'round' && w !== 'bevel') fail(cmd);
        i++;
        st.join = w!;
        break;
      }
      case 'font': {
        const spec = d[i];
        if (spec === undefined || spec.t !== K.Block) fail(cmd);
        i++;
        const fd = (spec as BlockCell).s.data.slice((spec as BlockCell).i);
        for (let j = 0; j < fd.length; j++) {
          const f = fd[j]!;
          if (f.t === K.SetWord && spell((f as WordCell).sym).toLowerCase() === 'size' && num(fd[j + 1]) !== null) {
            st.size = Math.max(0, num(fd[++j])!);
          } else if (word(f) === 'bold') st.bold = true;
          else if (word(f) === 'italic') st.italic = true;
          else if (word(f) === 'plain') st.bold = st.italic = false;
          else fail(cmd);
        }
        break;
      }
      case 'line': {
        const ps = points(cmd, 2);
        into.push(svgEl('polyline', { points: pts(ps), ...paint(false), stroke: penOf(ps) }));
        break;
      }
      case 'triangle': {
        const ps = points(cmd, 3);
        if (ps.length !== 3) fail(cmd);
        into.push(svgEl('polygon', { points: pts(ps), ...paint(true), stroke: penOf(ps) }));
        break;
      }
      case 'polygon': {
        const ps = points(cmd, 3);
        into.push(svgEl('polygon', { points: pts(ps), ...paint(true), stroke: penOf(ps) }));
        break;
      }
      case 'box': {
        const [x1, y1] = point(cmd);
        const [x2, y2] = point(cmd);
        const r = optNumber();
        const a: Record<string, string | number> = {
          x: Math.min(x1, x2), y: Math.min(y1, y2), width: thin(Math.abs(x2 - x1), st.pen), height: thin(Math.abs(y2 - y1), st.pen), ...paint(true),
          stroke: penOf([[x1, y1], [x2, y2]]),
        };
        if (r !== null) a['rx'] = Math.max(0, r);
        into.push(svgEl('rect', a));
        break;
      }
      case 'circle': {
        const [cx, cy] = point(cmd);
        const r = Math.max(0, number(cmd));
        const given = optNumber();
        const ry = given === null ? null : Math.max(0, given);
        const stroke = penOf([[cx - r, cy - (ry ?? r)], [cx + r, cy + (ry ?? r)]]);
        into.push(ry === null
          ? svgEl('circle', { cx, cy, r, ...paint(true), stroke })
          : svgEl('ellipse', { cx, cy, rx: thin(r, st.pen), ry: thin(ry, st.pen), ...paint(true), stroke }));
        break;
      }
      case 'ellipse': {
        const [x, y] = point(cmd);
        const [w, h] = size(cmd).map(n => Math.max(0, n)) as [number, number];
        const stroke = penOf([[x, y], [x + w, y + h]]);
        into.push(svgEl('ellipse', { cx: x + w / 2, cy: y + h / 2, rx: thin(w / 2, st.pen), ry: thin(h / 2, st.pen), ...paint(true), stroke }));
        break;
      }
      case 'arc': {
        const [cx, cy] = point(cmd);
        const [rx, ry] = size(cmd).map(n => Math.max(0, n)) as [number, number];
        // an angle less its whole turns, and at most one turn of sweep: the same arc, its numbers small enough to draw
        const begin = number(cmd) % 360;
        const sweep = Math.max(-360, Math.min(360, number(cmd)));
        const closed = word(d[i]) === 'closed';
        if (closed) i++;
        const stroke = penOf(arcExtent(cx, cy, rx, ry, begin, sweep, closed));
        into.push(svgEl('path', { d: arcPath(cx, cy, rx, ry, begin, sweep, closed), ...paint(closed), stroke }));
        break;
      }
      case 'curve': {
        const ps = points(cmd, 3);
        if (ps.length > 4) fail(cmd);
        const [p0, ...rest] = ps;
        const path = `M${round(p0![0])},${round(p0![1])} ${rest.length === 2 ? 'Q' : 'C'}${pts(rest)}`;
        into.push(svgEl('path', { d: path, ...paint(false), stroke: penOf(curveExtent(ps)) }));
        break;
      }
      case 'text': {
        const [x, y] = point(cmd);
        const s = d[i];
        if (s === undefined || s.t !== K.String) fail(cmd);
        i++;
        const a: Record<string, string | number> = {
          x, y, 'dominant-baseline': 'hanging', fill: st.pen ?? 'none', 'font-size': st.size, 'font-family': 'var(--tb-font)',
        };
        if (st.bold) a['font-weight'] = 'bold';
        if (st.italic) a['font-style'] = 'italic';
        into.push(svgEl('text', shade(a), [], text(s as StringCell)));
        break;
      }
      case 'translate': case 'rotate': case 'scale': {
        let t: string;
        if (cmd === 'translate') {
          const [x, y] = point(cmd);
          t = `translate(${round(x)} ${round(y)})`;
          st.m = times(st.m, translated(x, y));
          st.space = ++kit.marks;
        } else if (cmd === 'rotate') {
          const a = number(cmd);
          const c = optPoint();
          t = c === null ? `rotate(${round(a)})` : `rotate(${round(a)} ${round(c[0])} ${round(c[1])})`;
          st.m = times(st.m, rotated(a, c));
          st.space = ++kit.marks;
        } else {
          const x = number(cmd);
          const y = optNumber() ?? x;
          t = `scale(${fine(x)} ${fine(y)})`;
          st.m = times(st.m, scaled(x, y));
          st.space = ++kit.marks;
        }
        // the rest of this block is drawn inside the transform
        const g = svgEl('g', { transform: t });
        into.push(g);
        into = g.kids;
        break;
      }
      case 'push': {
        const inner = d[i];
        if (inner === undefined || inner.t !== K.Block) fail(cmd);
        i++;
        const g = svgEl('g');
        into.push(g);
        run(inner as BlockCell, { ...st, ext: { ...st.ext } }, g.kids, spread, kit);
        break;
      }
      default: {
        const own = into;
        const at: At = {
          d, i, spread, st: view(), kit, into: own,
          paint: (closed, ps) => ({ ...paint(closed), stroke: penOf(ps) }),
          shade,
          mark: () => ++kit.marks,
          nest: (block, ext) => {
            const g = svgEl('g');
            own.push(g);
            run(block, { ...st, ext: { ...ext } }, g.kids, spread, kit);
          },
        };
        const next = addOn(cmd, () => commands.get(cmd)!.read(at));
        // never back, never past the block: a read that gives anything else would loop or lose the rest
        if (!within(next, i, d.length)) fail(cmd);
        i = next;
      }
    }
    if (name !== null) {
      for (const e of target.slice(from)) e.attrs['data-shape'] = name;
      name = null;
    }
  }
}

/** The SVG path of an arc: angles in degrees, 0 at three o'clock, going clockwise, as in Red. */
function arcPath(cx: number, cy: number, rx: number, ry: number, begin: number, sweep: number, closed: boolean): string {
  const at = (deg: number): [number, number] => {
    const r = (deg * Math.PI) / 180;
    return [cx + rx * Math.cos(r), cy + ry * Math.sin(r)];
  };
  // a full turn is two halves: one arc cannot start and end at the same point
  if (Math.abs(sweep) >= 360) {
    const [x0, y0] = at(begin);
    const [x1, y1] = at(begin + 180);
    return `M${round(x0)},${round(y0)} A${round(rx)},${round(ry)} 0 1 1 ${round(x1)},${round(y1)} A${round(rx)},${round(ry)} 0 1 1 ${round(x0)},${round(y0)}${closed ? ' Z' : ''}`;
  }
  const [x0, y0] = at(begin);
  const [x1, y1] = at(begin + sweep);
  const large = Math.abs(sweep) > 180 ? 1 : 0;
  const dir = sweep >= 0 ? 1 : 0;
  const arc = `A${round(rx)},${round(ry)} 0 ${large} ${dir} ${round(x1)},${round(y1)}`;
  return closed ? `M${round(cx)},${round(cy)} L${round(x0)},${round(y0)} ${arc} Z` : `M${round(x0)},${round(y0)} ${arc}`;
}

function kindOf(c: Cell): string {
  return c.t === K.String ? 'a string' : c.t === K.Pair ? 'a pair' : c.t === K.Integer || c.t === K.Decimal ? 'a number' : 'that';
}
