// --- faces that come, go and move --------------------------------------------------
//
// What motion.ts does for one element, done for the faces of a container drawn again
// (a pane changed by code, the entries of a rows field), and for a row of data that
// leaves one table or list and comes into another in the same repaint, as a card
// that changes lanes in a board: it travels from where it was to where it is.

import type { Cell, Ctx } from '../../core/index.ts';
import { mayMove, glide, glideAll, appear, leave } from '../motion.ts';
import { DRAW_ALL_UP_TO } from '../rows.ts';
import { byNode } from './mount.ts';
import { sameRow } from './tables.ts';

/** Where each face of a container stood, by the face, before it was drawn again. */
export type Places = Map<Ctx, { el: HTMLElement; at: DOMRect }>;

/** The faces a container shows, and the buttons a form gathers in its row of actions. */
function facesOf(box: HTMLElement): HTMLElement[] {
  return Array.from(box.querySelectorAll<HTMLElement>(':scope > *, :scope > .tb-actions > *'))
    .filter(e => !e.classList.contains('tb-leaving') && byNode.has(e));
}

/** Where the faces of a container on show stand now; null when the page may not move, or they are too many. */
export function placesOf(box: HTMLElement): Places | null {
  if (!box.isConnected || !mayMove(box)) return null;
  const faces = facesOf(box);
  if (faces.length > DRAW_ALL_UP_TO) return null;
  const was: Places = new Map();
  for (const e of faces) {
    const at = e.getBoundingClientRect();
    if (at.width > 0 || at.height > 0) was.set(byNode.get(e)!.face.ctx, { el: e, at });
  }
  return was;
}

/**
 * After the container was drawn again: a face that was there glides from where it
 * stood, a new one fades in, and one taken out fades where it stood. As with the rows
 * of a table, not when new faces take the place of all of them, or are too many: only
 * the first face of an empty container.
 */
export function moveFaces(box: HTMLElement, was: Places): void {
  const now = facesOf(box);
  const kept = now.some(e => was.has(byNode.get(e)!.face.ctx));
  if (now.length > DRAW_ALL_UP_TO || !(kept || now.length === 0 || (was.size === 0 && now.length === 1))) {
    for (const { el } of was.values()) el.remove();
    return;
  }
  const stayed: [HTMLElement, DOMRect][] = [];
  const came: HTMLElement[] = [];
  for (const e of now) {
    const ctx = byNode.get(e)!.face.ctx;
    const before = was.get(ctx);
    if (before === undefined) came.push(e);
    else {
      was.delete(ctx);
      stayed.push([e, before.at]);
    }
  }
  glideAll(stayed);
  for (const e of came) appear(e);
  for (const { el, at } of was.values()) {
    if (!el.isConnected) box.append(el);
    leave(el, at);
  }
}

// --- a row that goes from one table or list to another -------------------------------

let going: { row: Cell; el: HTMLElement; at: DOMRect }[] = [];
let coming: { row: Cell; el: HTMLElement }[] = [];
let queued = false;

/** A row left a table or list, from `at`. */
export function rowWent(row: Cell, el: HTMLElement, at: DOMRect): void {
  going.push({ row, el, at });
  meetSoon();
}

/** A row came into a table or list. */
export function rowCame(row: Cell, el: HTMLElement): void {
  coming.push({ row, el });
  meetSoon();
}

/** Once every face of this repaint is drawn, before the browser paints. */
function meetSoon(): void {
  if (queued) return;
  queued = true;
  queueMicrotask(meet);
}

/** The same row gone from one and come into another travels: the one that went leaves at once. */
function meet(): void {
  queued = false;
  for (const c of coming) {
    const i = going.findIndex(g => sameRow(g.row, c.row));
    if (i < 0) continue;
    const g = going[i]!;
    going.splice(i, 1);
    for (const a of g.el.getAnimations()) a.cancel();
    for (const a of c.el.getAnimations()) a.cancel();
    glide(c.el, g.at);
  }
  going = [];
  coming = [];
}
