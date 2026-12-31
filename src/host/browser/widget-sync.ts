// --- widget: its value and facets kept the same on both sides ---------------------
//
// Each field a widget shares with its element (its value and each facet) is kept as two JSON texts: what the
// element holds now, read when it sends a change or set when the program writes it, and what the program was
// last told or gave. The two differ while a change the element sent waits for its turn: the program then hears
// the change with the value and facets the element had when it sent it, and a write of the program reaches the
// element, but a field the program only caught up on is not set back over a newer one the element is still to tell.

import { K, toJson, wordOf, type Cell, type ObjectCell } from '../../core/index.ts';
import { get } from './faces.ts';
import { jsOf } from '../js-json.ts';
import { fromJs, namesOf, changedJson, forgetCell, safeProp } from './widget-talk.ts';

/**
 * One shared field: the element's JSON now and the change that read it (0 if the program wrote it), the program's
 * JSON and the last change whose turn gave it the field. While seq > heard, a change still to come tells the program.
 */
type Field = { held: string; seq: number; known: string; heard: number };
type Shared = { fields: Map<string, Field>; sent: number };

/** The key of the value among the fields; facet names are words, which never start with a colon. */
export const VALUE = ':value';

const shared = new WeakMap<HTMLElement, Shared>();

function stateOf(node: HTMLElement): Shared {
  let s = shared.get(node);
  if (s === undefined) shared.set(node, s = { fields: new Map(), sent: 0 });
  return s;
}
function fieldOf(s: Shared, name: string): Field {
  let f = s.fields.get(name);
  if (f === undefined) s.fields.set(name, f = { held: '', seq: 0, known: '', heard: 0 });
  return f;
}

/** A field as the element had it when it sent a change. */
export type Taken = { name: string; v: Cell; json: string };
/** A change the element sent: which one, and its fields as they were then. */
export type Sent = { seq: number; fields: Taken[] };

function readProp(node: HTMLElement, name: string): { ok: true; x: unknown } | { ok: false } {
  try {
    return { ok: true, x: (node as unknown as Record<string, unknown>)[name] };
  } catch (e) {
    // a getter that fails: the field keeps what it had, the others are still read
    console.warn(`Trebol: the widget facet ${name} could not be read: ${(e as Error)?.message ?? String(e)}`);
    return { ok: false };
  }
}

/**
 * Reads the value and each facet as the element has them when it sends a change, at once: they are what the
 * element holds now, and what its handler is to find when the change's turn comes.
 */
export function takeSent(face: ObjectCell, node: HTMLElement): Sent {
  const s = stateOf(node);
  const seq = ++s.sent;
  const fields: Taken[] = [];
  const names: Array<[string, string]> = [[VALUE, 'value'], ...namesOf(face, 'facets')
    .filter(n => n.toLowerCase() !== 'value').map(n => [n, n] as [string, string])];
  for (const [name, prop] of names) {
    const r = readProp(node, prop);
    if (!r.ok) continue;
    const v = fromJs(r.x);
    const json = toJson(v);
    const f = fieldOf(s, name);
    f.held = json;
    f.seq = seq;
    fields.push({ name, v, json });
  }
  return { seq, fields };
}

/**
 * When a change's turn comes, the facets (`value` false) or the value (true) the program has not heard yet, as the
 * element had them, as [name value ...]; the program knows them from now, so each part is heard just before it is
 * given: a repaint between the facets and the value does not take the value for one the program wrote.
 */
export function hearSent(node: HTMLElement, sent: Sent, value: boolean): Cell[] {
  const s = stateOf(node);
  const out: Cell[] = [];
  for (const { name, v, json } of sent.fields) {
    if ((name === VALUE) !== value) continue;
    const f = fieldOf(s, name);
    f.heard = sent.seq;
    if (f.known === json) continue;
    f.known = json;
    // the cell the program had is no longer what the element holds: put back, it is given again
    forgetCell(node, name === VALUE ? 'value' : name);
    out.push(wordOf(K.Word, name), v);
  }
  return out;
}

/**
 * The JSON to set on the element for a field of the face, or null to leave it: set when the program changed the
 * field, or when the element holds something else that no change still waiting will tell the program.
 */
export function toElement(node: HTMLElement, name: string, cell: Cell): string | null {
  const json = changedJson(node, name === VALUE ? 'value' : name, cell);
  if (json === null) return null;
  const s = stateOf(node);
  const f = fieldOf(s, name);
  const programs = json !== f.known;
  f.known = json;
  if (json === f.held) return null;
  // the element is ahead, by a change it sent that waits for its turn: that change brings it to the program
  if (!programs && f.seq > f.heard) return null;
  f.held = json;
  f.seq = 0;
  return json;
}

/** Sets on the element each facet the program changed, or that the element holds otherwise with nothing to tell. */
export function writeFacets(face: ObjectCell, node: HTMLElement): void {
  for (const name of namesOf(face, 'facets')) {
    if (name.toLowerCase() === 'value') continue;
    const json = toElement(node, name, get(face, name));
    if (json === null) continue;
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
