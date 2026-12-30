// --- widget: what its element and the program say to each other ------------------
//
// Beyond its value, a widget's element sends events, keeps facets (fields of the face
// mirrored to its properties of the same names) and answers the methods the style names
// in actions:. One widget's events are handled one after another, in the order sent:
// a select sent before a menu has run its on-select when the menu is read.

import { K, NONE, isSeries, spell, toJson, parseJson, native, value, throwError, makeError, wordOf, type Cell, type Ctx, type Series, type ObjectCell, type WordCell, type BlockCell } from '../../core/index.ts';
import { get, str } from './faces.ts';
import { byCtx, fire, showError } from './mount.ts';
import { trebolEntries, openMenu } from './menus.ts';
import { jsOf, jsonOf } from '../js-json.ts';

/** A JavaScript value as Trebol's, as JSON carries it (a BigInt as a 64-bit integer); none for what JSON cannot write. */
export function fromJs(x: unknown): Cell {
  let json: string | undefined;
  try {
    json = jsonOf(x);
  } catch {
    json = undefined;
  }
  if (json === undefined) return NONE;
  const v = parseJson(json);
  return typeof v === 'string' ? NONE : v;
}

/** The words of a block field of the face (facets, actions), spelled as written: they name properties and methods. */
export function namesOf(face: ObjectCell, field: string): string[] {
  const b = get(face, field);
  if (b.t !== K.Block) return [];
  return (b as BlockCell).s.data.slice((b as BlockCell).i)
    .filter(w => w.t === K.Word || w.t === K.LitWord)
    .map(w => spell((w as WordCell).sym));
}

/**
 * The newest version of anything inside a value: every edit of a series or an object's field gives it the next
 * version of one clock, so a value whose newest version is no newer than before has not changed. Walking it costs
 * a fraction of writing it as JSON, which a graph of thousands of rows makes worth sparing on each repaint.
 */
export function newest(c: Cell): number {
  let max = 0;
  const seenS = new Set<Series<unknown>>();
  const seenC = new Set<Ctx>();
  const todo: Cell[] = [c];
  const more = (x: unknown): boolean => {
    if (typeof x !== 'object' || x === null) return false; // strings and binaries hold numbers
    const k = (x as Cell).t;
    if (isSeries(k) || k === K.Map || k === K.Object) todo.push(x as Cell);
    return true;
  };
  while (todo.length > 0) {
    const x = todo.pop()!;
    if (x.t === K.Object) {
      const ctx = (x as ObjectCell).ctx;
      if (seenC.has(ctx)) continue;
      seenC.add(ctx);
      if ((ctx.ver ?? 0) > max) max = ctx.ver!;
      for (const v of ctx.vals) more(v);
    } else {
      const sr = (x as { s: Series<unknown> }).s;
      if (seenS.has(sr)) continue;
      seenS.add(sr);
      if ((sr.ver ?? 0) > max) max = sr.ver!;
      for (const v of sr.data) if (!more(v)) break;
    }
  }
  return max;
}

const lastCells = new WeakMap<HTMLElement, Map<string, { cell: Cell; ver: number }>>();

/**
 * The JSON of a field of a widget's face, or null when it is the same cell as last time with nothing inside it
 * changed since, so it need not be written again.
 */
export function changedJson(node: HTMLElement, name: string, cell: Cell): string | null {
  let cells = lastCells.get(node);
  if (cells === undefined) lastCells.set(node, cells = new Map());
  const was = cells.get(name);
  const deep = isSeries(cell.t) || cell.t === K.Map || cell.t === K.Object;
  const ver = deep ? newest(cell) : 0;
  if (was !== undefined && was.cell === cell && (!deep || ver <= was.ver)) return null;
  cells.set(name, { cell, ver });
  return toJson(cell);
}

/** Properties of an element that take HTML or change what it is: props may come from data the app does not trust. */
const NO_PROPS = new Set(['innerhtml', 'outerhtml', 'srcdoc', 'insertadjacenthtml', '__proto__', 'constructor', 'prototype']);

/** The kinds of data: address that hold no page, so nothing in them runs wherever it is loaded. */
const SAFE_DATA = /^(image\/(png|jpeg|jpg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|(audio|video|font)\/[a-z0-9.+-]+|text\/(plain|csv)|application\/(json|octet-stream|pdf))$/;

/**
 * Whether a prop's value is an address that runs script where it is followed or loaded (javascript:, vbscript:, or a
 * data: address of any kind but the ones in SAFE_DATA): not set whatever the prop is called, as href, src, action,
 * formAction or an element's own may take one. Read as the browser reads it: a list is the text the element makes
 * of it (its items joined by commas), and spaces and control characters around and inside the scheme are dropped.
 */
function runsScript(v: unknown): boolean {
  const text = typeof v === 'string' ? v : Array.isArray(v) ? String(v) : null;
  if (text === null) return false;
  const bare = text.replace(/[\u0000-\u0020]/g, '').toLowerCase();
  if (/^(javascript|vbscript):/.test(bare)) return true;
  if (!bare.startsWith('data:')) return false;
  const kind = /^data:([^;,]*)/.exec(bare)![1]!;
  return kind !== '' && (kind.includes('xml') || !SAFE_DATA.test(kind));
}

/**
 * Whether a property may be set on a widget's element: props and facets may come from data the app does not trust,
 * so none that takes HTML or changes what the element is, and no value that runs script.
 */
export function safeProp(name: string, v: unknown): boolean {
  return !NO_PROPS.has(name.toLowerCase()) && !runsScript(v);
}

/**
 * Forgets the cell last given to the element for a field, as the element has just said what it holds instead: a
 * handler that puts the old cell back must then give it to the element again.
 */
export function forgetCell(node: HTMLElement, name: string): void {
  lastCells.get(node)?.delete(name);
}

/** The last JSON of each facet given to or read from each element, so only a change crosses. */
export const facetsSet = new WeakMap<HTMLElement, Map<string, string>>();

const queues = new WeakMap<HTMLElement, Promise<unknown>>();

/**
 * Runs `job` after every event of this element sent before it has been handled. A job that fails is told on the
 * console and the ones after it still run; a long one (a handler waiting for a dialog) makes them wait.
 */
export function inTurn(node: HTMLElement, job: () => Promise<unknown>): Promise<unknown> {
  const next = (queues.get(node) ?? Promise.resolve()).then(job).catch((e: unknown) => {
    showError(`Trebol: a widget's event could not be handled: ${(e as Error)?.message ?? String(e)}`);
  });
  queues.set(node, next);
  return next;
}

/** A facet as the element had it when it sent an event. */
export type TakenFacet = { name: string; v: Cell; json: string };

/** Each facet as the element has it now, read when its event comes, so its handler finds them as they were then. */
export function takeFacets(face: ObjectCell, node: HTMLElement): TakenFacet[] {
  const out: TakenFacet[] = [];
  for (const name of namesOf(face, 'facets')) {
    let x: unknown;
    try {
      x = (node as unknown as Record<string, unknown>)[name];
    } catch (e) {
      // a getter that fails: the field keeps what it had, the other facets are still read
      console.warn(`Trebol: the widget facet ${name} could not be read: ${(e as Error)?.message ?? String(e)}`);
      continue;
    }
    const v = fromJs(x);
    out.push({ name, v, json: toJson(v) });
  }
  return out;
}

/**
 * The facets taken whose JSON differs from what last crossed, as [name value ...], when their event's turn comes;
 * their JSON is kept as crossed.
 */
export function changedFacets(node: HTMLElement, taken: TakenFacet[]): Cell[] {
  const set = facetsSet.get(node)!;
  const out: Cell[] = [];
  for (const { name, v, json } of taken) {
    if (set.get(name) === json) continue;
    set.set(name, json);
    forgetCell(node, name);
    out.push(wordOf(K.Word, name), v);
  }
  return out;
}

/** Sets on the element each facet whose field changed since last crossed. */
export function writeFacets(face: ObjectCell, node: HTMLElement): void {
  const set = facetsSet.get(node)!;
  for (const name of namesOf(face, 'facets')) {
    if (name.toLowerCase() === 'value') continue;
    const json = changedJson(node, name, get(face, name));
    if (json === null || set.get(name) === json) continue;
    set.set(name, json);
    const v = jsOf(json);
    if (!safeProp(name, v)) {
      console.warn(`Trebol: the widget facet ${name} is not set: it could run script or change what the element is`);
      continue;
    }
    try {
      (node as unknown as Record<string, unknown>)[name] = v;
    } catch {
      // a property the element will not take: the others still go
    }
  }
}

/** Listens to the element's events: select and menu always, any other the face has an on- word for. */
export function listenWidget(face: ObjectCell, node: HTMLElement, names: string[]): void {
  for (const name of new Set(['select', 'menu', ...names])) {
    node.addEventListener(name, ev => {
      // select and menu are also events the browser sends from inside an element (text chosen, right click)
      if ((name === 'select' || name === 'menu') && (ev.target !== node || !(ev instanceof CustomEvent))) return;
      const detail = fromJs((ev as CustomEvent).detail);
      void inTurn(node, async () => {
        await fire('ui-widget-event', face, wordOf(K.Word, name), detail);
        if (name === 'menu') openWidgetMenu(face, node, detail);
      });
    });
  }
}

function openWidgetMenu(face: ObjectCell, node: HTMLElement, detail: Cell): void {
  const menu = get(face, 'menu');
  if (menu.t !== K.Block || !node.isConnected) return;
  const d = detail.t === K.Map ? (jsOf(toJson(detail)) as Record<string, unknown>) : {};
  const r = node.getBoundingClientRect();
  const x = typeof d['x'] === 'number' ? d['x'] : r.left + 8;
  const y = typeof d['y'] === 'number' ? d['y'] : r.top + 8;
  const row = d['row'] !== undefined ? fromJs(d['row']) : NONE;
  const entries = trebolEntries(face, menu as BlockCell, row);
  if (entries.length > 0) openMenu(entries, x, y, node);
}

/** The function a name gives on every element, from HTMLElement up to Object, read without calling a getter. */
function everyElements(name: string): unknown {
  for (let p: object | null = HTMLElement.prototype; p !== null; p = Object.getPrototypeOf(p) as object | null) {
    const d = Object.getOwnPropertyDescriptor(p, name);
    if (d !== undefined) return d.value;
  }
  return undefined;
}

native('ui-act', '["Calls a method of the element of a widget and gives what it answers." face [object!] name [word!] args [block!]]', (_t, f, v) => {
  if (f.phase === 1) return value(v!);
  const face = f.args[0] as ObjectCell;
  const asked = spell((f.args[1] as WordCell).sym);
  // only a method the style names, by the spelling it gives (words compare without case)
  const name = namesOf(face, 'actions').find(n => n.toLowerCase() === asked.toLowerCase());
  if (name === undefined) {
    return throwError('script', 'invalid-arg', `act: ${asked} is not one of the actions of ${str(face, 'tag') ?? 'the face'}`);
  }
  const m = byCtx.get(face.ctx);
  const node = m?.box as (HTMLElement & Record<string, unknown>) | undefined;
  if (node === undefined || !node.isConnected || !node.classList.contains('tb-widget')) return value(NONE);
  // a tag no script has defined yet is a plain element: nothing to ask
  if (node.tagName.includes('-') && customElements.get(node.tagName.toLowerCase()) === undefined) return value(NONE);
  const method = node[name];
  if (typeof method !== 'function') {
    return throwError('script', 'invalid-arg', `act: the element <${node.tagName.toLowerCase()}> has no method ${name}`);
  }
  // what every element can do (take HTML, move, remove itself) is not the element's to offer
  if (method === everyElements(name)) {
    return throwError('script', 'invalid-arg', `act: ${name} is a method every element has, which act does not call`);
  }
  const args = jsOf(toJson(f.args[2] as BlockCell)) as unknown[];
  let answer: unknown;
  try {
    answer = (method as (...a: unknown[]) => unknown).apply(node, args);
  } catch (e) {
    return throwError('script', 'invalid-arg', `act: ${name}: ${(e as Error)?.message ?? String(e)}`);
  }
  f.phase = 1;
  return {
    k: 'await',
    p: Promise.resolve(answer).then(
      x => {
        // no answer is none; an answer JSON cannot write is an error, not a none that hides it
        if (x === undefined || x === null) return NONE;
        let json: string | undefined;
        try {
          json = jsonOf(x);
        } catch {
          json = undefined;
        }
        if (json === undefined) throw makeError('script', 'invalid-arg', `act: ${name}: its answer cannot be carried as JSON`);
        const v = parseJson(json);
        return typeof v === 'string' ? NONE : v;
      },
      (e: unknown) => {
        // as a method that throws at once: the error is the script's, not the host's
        throw makeError('script', 'invalid-arg', `act: ${name}: ${(e as Error)?.message ?? String(e)}`);
      },
    ),
  };
});

