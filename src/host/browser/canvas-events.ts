// --- the pointer and the keys on a canvas ---------------------------------------------
//
// As in Red: on-down and on-up when a button goes down and up on the canvas; on-over when the pointer comes and
// goes (event/away?), at each move while a button is down, and at each move with `all-over`. event/offset is
// where the pointer is in the canvas's own space, its extent, however big the canvas is drawn; event/shape is
// the name a set-word gave the shape under it in the draw block (`sun: circle 60x60 20`), or none. A canvas
// that answers the pointer or keys can take the focus, and on-key gets the arrows without the page scrolling.

import { K, NONE, TRUE, FALSE, pair, wordOf, type Cell } from '../../core/index.ts';
import { get, flag } from './faces.ts';
import { type Mounted } from './mount.ts';
import { fireEvent, handlerFor } from './events.ts';

/** Keys a canvas with on-key keeps from the page, which would scroll with them. */
const KEPT_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'PageUp', 'PageDown', 'Home', 'End']);

/** Where a point of the page is in the canvas's own space, as Red gives event/offset: a pair of whole units. */
export function canvasOffset(m: Mounted, x: number, y: number): Cell {
  const svg = m.kids as SVGSVGElement;
  const r = svg.getBoundingClientRect();
  const ext = get(m.face, 'extent');
  const [w, h] = ext.t === K.Pair ? [ext.x, ext.y] : [300, 150];
  const ux = r.width === 0 ? 0 : ((x - r.left) / r.width) * w;
  const uy = r.height === 0 ? 0 : ((y - r.top) / r.height) * h;
  return pair(Math.round(ux), Math.round(uy));
}

/**
 * The name of the shape of the canvas at a point of the page: the topmost named one, innermost first, so a label
 * drawn over a named box with no name of its own does not hide it; none if there is none.
 */
export function canvasShape(m: Mounted, x: number, y: number): Cell {
  const svg = m.kids as SVGSVGElement;
  for (const at of document.elementsFromPoint(x, y)) {
    if (!svg.contains(at) || at === svg) continue;
    const named = at.closest('[data-shape]');
    if (named !== null && svg.contains(named)) return wordOf(K.LitWord, named.getAttribute('data-shape')!);
  }
  return NONE;
}

/** Each canvas's pointer: whether a button is down on it, and when it last moved on it. */
const pointers = new WeakMap<Mounted, { pressed: boolean; moved: number }>();

/**
 * Whether a canvas's drawing follows the pointer now: a button is down on it, or the pointer has just moved on
 * it. A drawing changed then is drawn at once, so what is dragged stays under the pointer.
 */
export function followsPointer(m: Mounted): boolean {
  const p = pointers.get(m);
  return p !== undefined && (p.pressed || performance.now() - p.moved < 150);
}

export function canvasEvents(m: Mounted): void {
  const f = m.face;
  const node = m.el;
  const down = handlerFor(f, 'on-down');
  const up = handlerFor(f, 'on-up');
  const over = handlerFor(f, 'on-over');
  const keys = handlerFor(f, 'on-key');
  if (down || up || keys) node.tabIndex = 0;
  // what takes the focus says what it is: with on-key the keys go to it (a screen reader does not take them for
  // itself), with only the pointer it is a group; its name, from its text, is put on it where it is drawn
  if (keys) node.setAttribute('role', 'application');
  else if (down || up) node.setAttribute('role', 'group');
  // dragging on a touch screen moves on the canvas, not the page
  if (down || up) node.classList.add('tb-pointer');
  const b = (x: boolean): Cell => x ? TRUE : FALSE;
  const fields = (ev: PointerEvent): [string, Cell][] => [
    ['offset', canvasOffset(m, ev.clientX, ev.clientY)], ['shape', canvasShape(m, ev.clientX, ev.clientY)],
    ['ctrl?', b(ev.ctrlKey)], ['shift?', b(ev.shiftKey)], ['alt?', b(ev.altKey)], ['meta?', b(ev.metaKey)],
  ];
  let pressed = false;
  // the pointer that pressed: a second finger neither ends its drag nor joins it
  let presser: number | null = null;
  const seen = { pressed: false, moved: -Infinity };
  pointers.set(m, seen);
  // moves come faster than frames: the last one of each frame is told
  let moved: PointerEvent | null = null;
  let frame = 0;
  const tellMove = (): void => {
    frame = 0;
    if (moved === null) return;
    const ev = moved;
    moved = null;
    fireEvent(f, 'on-over', [...fields(ev), ['away?', FALSE], ['down?', b(pressed)]]);
  };
  // what came before a press, a release or a leave is told before it
  const flush = (): void => {
    if (frame !== 0) cancelAnimationFrame(frame);
    tellMove();
  };
  node.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || presser !== null) return;
    flush();
    pressed = true;
    presser = ev.pointerId;
    seen.pressed = true;
    // the canvas keeps the pointer while the button is down, so a drag goes on outside it
    if (down || up || over) node.setPointerCapture(ev.pointerId);
    if (down) fireEvent(f, 'on-down', fields(ev));
  });
  const release = (ev: PointerEvent): void => {
    if (!pressed || ev.pointerId !== presser) return;
    flush();
    pressed = false;
    presser = null;
    seen.pressed = false;
    if (up) fireEvent(f, 'on-up', fields(ev));
  };
  node.addEventListener('pointerup', release);
  node.addEventListener('pointercancel', release);
  // the canvas lost the pointer (taken from the page, or the canvas went): its release would never come
  node.addEventListener('lostpointercapture', release);
  if (over) {
    node.addEventListener('pointerenter', ev => {
      if (!pressed) fireEvent(f, 'on-over', [...fields(ev), ['away?', FALSE], ['down?', FALSE]]);
    });
    node.addEventListener('pointermove', ev => {
      if (pressed ? ev.pointerId !== presser : !flag(f, 'all-over')) return;
      seen.moved = performance.now();
      moved = ev;
      if (frame === 0) frame = requestAnimationFrame(tellMove);
    });
    node.addEventListener('pointerleave', ev => {
      if (pressed) return;
      flush();
      fireEvent(f, 'on-over', [...fields(ev), ['away?', TRUE], ['down?', FALSE]]);
    });
  }
  if (keys) node.addEventListener('keydown', ev => {
    if (KEPT_KEYS.has(ev.key)) ev.preventDefault();
  });
}
