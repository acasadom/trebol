// --- widget: what its element and the program say to each other ------------------
//
// Beyond its value, a widget's element sends events, keeps facets (fields of the face
// mirrored to its properties of the same names) and answers the methods the style names
// in actions:. One widget's events are handled one after another, in the order sent:
// a select sent before a menu has run its on-select when the menu is read.

import { K, NONE, spell, toJson, parseJson, native, value, throwError, wordOf, type Cell, type ObjectCell, type WordCell, type BlockCell } from '../../core/index.ts';
import { get } from './faces.ts';
import { byCtx, fire } from './mount.ts';
import { trebolEntries, openMenu } from './menus.ts';

/** A JavaScript value as Trebol's, as JSON carries it; none for what JSON cannot write. */
export function fromJs(x: unknown): Cell {
  let json: string | undefined;
  try {
    json = JSON.stringify(x);
  } catch {
    json = undefined;
  }
  if (json === undefined) return NONE;
  const v = parseJson(json);
  return typeof v === 'string' ? NONE : v;
}

/** The words of a block field of the face (facets, actions), lowercase. */
export function namesOf(face: ObjectCell, field: string): string[] {
  const b = get(face, field);
  if (b.t !== K.Block) return [];
  return (b as BlockCell).s.data.slice((b as BlockCell).i)
    .filter(w => w.t === K.Word || w.t === K.LitWord)
    .map(w => spell((w as WordCell).sym).toLowerCase());
}

/** The last JSON of each facet given to or read from each element, so only a change crosses. */
export const facetsSet = new WeakMap<HTMLElement, Map<string, string>>();

const queues = new WeakMap<HTMLElement, Promise<unknown>>();

/** Runs `job` after every event of this element sent before it has been handled. */
export function inTurn(node: HTMLElement, job: () => Promise<unknown>): Promise<unknown> {
  const next = (queues.get(node) ?? Promise.resolve()).then(job, job);
  queues.set(node, next);
  return next;
}

/** The facets whose element property changed since last crossed, as [name value ...]; their JSON is kept. */
export function readFacets(face: ObjectCell, node: HTMLElement): Cell[] {
  const set = facetsSet.get(node)!;
  const out: Cell[] = [];
  for (const name of namesOf(face, 'facets')) {
    const v = fromJs((node as unknown as Record<string, unknown>)[name]);
    const json = toJson(v);
    if (set.get(name) === json) continue;
    set.set(name, json);
    out.push(wordOf(K.Word, name), v);
  }
  return out;
}

/** Sets on the element each facet whose field changed since last crossed. */
export function writeFacets(face: ObjectCell, node: HTMLElement): void {
  const set = facetsSet.get(node)!;
  for (const name of namesOf(face, 'facets')) {
    if (name === 'value') continue;
    const json = toJson(get(face, name));
    if (set.get(name) === json) continue;
    set.set(name, json);
    try {
      (node as unknown as Record<string, unknown>)[name] = JSON.parse(json) as unknown;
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
  const d = detail.t === K.Map ? (JSON.parse(toJson(detail)) as Record<string, unknown>) : {};
  const r = node.getBoundingClientRect();
  const x = typeof d['x'] === 'number' ? d['x'] : r.left + 8;
  const y = typeof d['y'] === 'number' ? d['y'] : r.top + 8;
  const row = d['row'] !== undefined ? fromJs(d['row']) : NONE;
  const entries = trebolEntries(face, menu as BlockCell, row);
  if (entries.length > 0) openMenu(entries, x, y, node);
}

native('ui-act', '["Calls a method of the element of a widget and gives what it answers." face [object!] name [word!] args [block!]]', (_t, f, v) => {
  if (f.phase === 1) return value(v!);
  const face = f.args[0] as ObjectCell;
  const name = spell((f.args[1] as WordCell).sym);
  const m = byCtx.get(face.ctx);
  const node = m?.box as (HTMLElement & Record<string, unknown>) | undefined;
  if (node === undefined || !node.isConnected || !node.classList.contains('tb-widget')) return value(NONE);
  // a tag no script has defined yet is a plain element: nothing to ask
  if (node.tagName.includes('-') && customElements.get(node.tagName.toLowerCase()) === undefined) return value(NONE);
  const method = node[name];
  if (typeof method !== 'function' || Object.prototype.hasOwnProperty.call(Object.prototype, name)) {
    return throwError('script', 'invalid-arg', `act: the element <${node.tagName.toLowerCase()}> has no method ${name}`);
  }
  const args = JSON.parse(toJson(f.args[2] as BlockCell)) as unknown[];
  let answer: unknown;
  try {
    answer = (method as (...a: unknown[]) => unknown).apply(node, args);
  } catch (e) {
    return throwError('script', 'invalid-arg', `act: ${name}: ${(e as Error)?.message ?? String(e)}`);
  }
  f.phase = 1;
  return {
    k: 'await',
    p: Promise.resolve(answer).then(fromJs, (e: unknown) => {
      throw new Error(`act: ${name}: ${(e as Error)?.message ?? String(e)}`);
    }),
  };
});

