// What add-ons add to the draw dialect: commands, pen kinds, and hooks on every shape's pen and attributes.
// The dialect keeps its own commands (pens of one color, lines, shapes, text, transforms, push); everything
// else comes through here, registered by an add-on's install(host) (src/host/addons.ts).

import type { Cell, BlockCell } from '../core/index.ts';
import type { El, Spread } from './draw.ts';
import type { Matrix } from './draw-matrix.ts';
import { drawColor } from './draw.ts';

/** What one drawing shares: the defs it makes, how it names them, and what add-ons keep for it. */
export interface Kit {
  defs: El[];
  ids: string;
  count: number;
  /** How many marking commands (transforms, and add-ons' own) the block has run so far, to number them. */
  marks: number;
  /** The canvas's own width and height, when known. */
  view: [number, number] | null;
  /** What add-ons keep for this drawing, by a key each chooses. */
  store: Map<string, unknown>;
}

/** The state in force that add-ons see: their own slots, and where the space shapes are drawn in sits. */
export interface ExtState {
  /** Add-ons' slots by key. A slot is set to a new value, never changed in place: push copies the object. */
  ext: Record<string, unknown>;
  m: Matrix;
  /** Which transform the space comes from, numbered in the order the block runs them. */
  space: number;
}

type Attrs = Record<string, string | number>;

/** What a command's reader gets. */
export interface At {
  d: Cell[];
  /** Just after the command's word. */
  i: number;
  spread: Spread;
  st: ExtState;
  kit: Kit;
  into: El[];
  paint(closed: boolean, points: Array<[number, number]>): Attrs;
  shade(a: Attrs): Attrs;
  mark(): number;
  nest(block: BlockCell, ext: Record<string, unknown>): void;
}

export interface Command {
  form: string;
  /** Reads the command's arguments and draws; gives the position after what it read. */
  read(at: At): number;
}

export interface PenKind {
  names: string[];
  form: string;
  says: string;
  read(d: Cell[], i: number, spread: Spread, kit: Kit): { url: string; i: number };
}

export type StrokeHook = (pen: string | null, points: Array<[number, number]>, width: number, kit: Kit) => string | null | undefined;
export type ShadeHook = (a: Attrs, st: ExtState, kit: Kit) => void;

export interface DrawParts {
  /** The add-on's name: extending again with it replaces everything it registered before. */
  name: string;
  commands?: Record<string, Command>;
  pens?: PenKind[];
  stroke?: StrokeHook;
  shade?: ShadeHook;
}

export const commands = new Map<string, Command>();
export const pens: PenKind[] = [];
export const strokes: StrokeHook[] = [];
export const shades: ShadeHook[] = [];

/** What each add-on registered, by its name, in the order the names first came. */
const parts = new Map<string, DrawParts>();

/** The dialect's own commands, and how each is written: add-ons add theirs through extendDraw. */
const CORE_COMMANDS: Record<string, string> = {
  pen: 'pen color [percent]',
  'fill-pen': 'fill-pen color [percent]',
  'line-width': 'line-width number',
  'line-cap': 'line-cap flat | square | round',
  'line-join': 'line-join miter | round | bevel',
  font: 'font [size: number bold italic]',
  line: 'line point point ...',
  box: 'box top-left bottom-right [corner-radius]',
  triangle: 'triangle point point point',
  polygon: 'polygon point point point ...',
  circle: 'circle center radius [radius-y]',
  ellipse: 'ellipse top-left size',
  arc: 'arc center radius begin sweep [closed]',
  curve: 'curve start control end, or curve start control control end',
  text: 'text top-left string',
  translate: 'translate offset',
  rotate: 'rotate angle [center]',
  scale: 'scale x y',
  push: 'push [commands]',
};

/** Whether a word is a command of the dialect, its own or an add-on's. */
export const isCommand = (w: string): boolean => Object.hasOwn(CORE_COMMANDS, w) || commands.has(w);

/** The commands of the dialect: its own, then add-ons' in the order they came. */
export const drawCommands = (): string[] => [...Object.keys(CORE_COMMANDS), ...commands.keys()];

/** How a command is written, with the pen kinds add-ons give for pen and fill-pen. */
export function drawForm(cmd: string): string {
  const own = Object.hasOwn(CORE_COMMANDS, cmd) ? CORE_COMMANDS[cmd]! : commands.get(cmd)?.form ?? '';
  return cmd === 'pen' || cmd === 'fill-pen' ? own + pens.map(p => `, or ${cmd} ${p.form}`).join('') : own;
}

/**
 * Adds an add-on's commands, pen kinds and hooks, under its name: the same name again replaces what it had, so
 * an add-on loaded twice (two copies, two addresses) counts once. A command the dialect has as its own, or a
 * command or pen kind another add-on has, is refused.
 */
export function extendDraw(p: DrawParts): void {
  const name = p?.name;
  if (typeof name !== 'string' || name === '') throw new Error('draw: extend takes the add-on\'s name, as name');
  for (const [other, q] of parts) {
    if (other === name) continue;
    for (const c of Object.keys(p.commands ?? {})) {
      if (Object.hasOwn(q.commands ?? {}, c)) throw new Error(`draw: the command ${c} comes from the add-on ${other}`);
    }
    for (const w of (p.pens ?? []).flatMap(k => k.names)) {
      if ((q.pens ?? []).some(k => k.names.includes(w))) throw new Error(`draw: the pen kind ${w} comes from the add-on ${other}`);
    }
  }
  // words are read lowercase: a name with capitals would never be reached, or would pass for one of the dialect's
  for (const c of Object.keys(p.commands ?? {})) {
    if (c === '' || c !== c.toLowerCase()) throw new Error(`draw: command names are lowercase, not ${c}`);
    if (Object.hasOwn(CORE_COMMANDS, c)) throw new Error(`draw already has a command ${c}`);
  }
  for (const w of (p.pens ?? []).flatMap(k => k.names)) {
    if (typeof w !== 'string' || w === '' || w !== w.toLowerCase()) throw new Error(`draw: pen kind names are lowercase, not ${String(w)}`);
    if (drawColor(w) !== undefined) throw new Error(`draw: ${w} is a color, not a pen kind`);
  }
  parts.set(name, p);
  commands.clear();
  pens.length = 0;
  strokes.length = 0;
  shades.length = 0;
  for (const q of parts.values()) {
    for (const [c, cmd] of Object.entries(q.commands ?? {})) commands.set(c, cmd);
    pens.push(...(q.pens ?? []));
    if (q.stroke !== undefined) strokes.push(q.stroke);
    if (q.shade !== undefined) shades.push(q.shade);
  }
}
