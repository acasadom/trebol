// What the person does to the graph: the pointer (click, drag, wheel, pinch, long press, right click, double
// click), the keyboard, and the tooltip over what the pointer rests on.

import type { Graph, Chosen } from './element.ts';
import { hitAt, inBox, nearestToward, toGraph, type Hit, type Pt } from './geometry.ts';

const MOVED = 4;
const LONG_PRESS = 550;
const TIP_DELAY = 500;

type Press =
  | { mode: 'node'; key: string; at: Pt; moved: boolean; shift: boolean; id: number }
  | { mode: 'edge'; at: Pt; moved: boolean; shift: boolean; id: number }
  | { mode: 'pan'; at: Pt; last: Pt; moved: boolean; shift: boolean; id: number }
  | { mode: 'box'; at: Pt; moved: boolean; shift: boolean; id: number };

export function listen(g: Graph): void {
  let press: Press | null = null;
  let longTimer = 0;
  let tipTimer = 0;
  let keyMenu = 0;
  let touchMenu = 0;
  const touches = new Map<number, Pt>();
  let pinch: { d: number; k: number } | null = null;

  const local = (ev: { clientX: number; clientY: number }): Pt => {
    const r = g.getBoundingClientRect();
    return { x: ev.clientX - r.left - g.clientLeft, y: ev.clientY - r.top - g.clientTop };
  };
  const hit = (p: Pt): Hit => hitAt(g.view, p.x, p.y, g.graphNodes, g.graphEdges, g.nodeShown, g.edgeShown);
  const chosenOf = (h: Hit): Chosen | null =>
    h === null ? null : { kind: h.kind, key: (h.kind === 'node' ? g.graphNodes[h.i]! : g.graphEdges[h.i]!).key };
  const same = (a: Chosen, b: Chosen): boolean => a.kind === b.kind && a.key === b.key;

  const hideTip = (): void => {
    clearTimeout(tipTimer);
    tipTimer = 0;
    g.tip.hidden = true;
  };
  const showTip = (p: Pt): void => {
    const h = hit(p);
    if (h === null) { g.tip.hidden = true; return; }
    let text: string;
    if (h.kind === 'node') {
      const n = g.graphNodes[h.i]!;
      text = [n.caption || String(n.row['id']), n.labels.join(', ')].filter(s => s !== '').join('\n');
    } else {
      const e = g.graphEdges[h.i]!;
      text = [e.caption, e.type].filter((s, k, a) => s !== '' && a.indexOf(s) === k).join('\n');
    }
    if (text === '') { g.tip.hidden = true; return; }
    g.tip.textContent = text;
    g.tip.hidden = false;
    const x = Math.min(p.x + 14, g.clientWidth - g.tip.offsetWidth - 4), y = Math.min(p.y + 18, g.clientHeight - g.tip.offsetHeight - 4);
    g.tip.style.left = `${Math.max(4, x)}px`;
    g.tip.style.top = `${Math.max(4, y)}px`;
  };

  /** A click: chooses what is under it (Shift adds or takes away); on the background, clears the choice. */
  const click = (p: Pt, shift: boolean): void => {
    const c = chosenOf(hit(p));
    if (c === null) {
      if (!shift) g.choose([]);
      return;
    }
    if (!shift) { g.choose([c]); return; }
    const had = g.chosen.some(x => same(x, c));
    g.choose(had ? g.chosen.filter(x => !same(x, c)) : [...g.chosen, c]);
  };

  /** The menu on what is at p: chosen first (kept when it is part of the choice), then the menu event. */
  const menu = (p: Pt, client: Pt): void => {
    hideTip();
    const c = chosenOf(hit(p));
    if (c === null) g.choose([]);
    else if (g.chosen.some(x => same(x, c))) g.choose(g.chosen);
    else g.choose([c]);
    g.menuAt(client.x, client.y);
  };

  /**
   * A press that ends with no click (the touch cancelled, a second finger, the pointer taken away): a node dragged
   * stays where it was left and Trebol reads it back there; a box drawn goes.
   */
  const drop = (pr: Press): void => {
    if (pr.mode === 'node' && pr.moved) g.changed();
    else if (pr.mode === 'box' && g.box !== null) { g.box = null; g.paint(); }
  };

  g.addEventListener('pointerdown', ev => {
    hideTip();
    if (ev.pointerType === 'touch') {
      // the first finger down: no other is on the screen, whatever ending the graph did not hear
      if (ev.isPrimary) { touches.clear(); pinch = null; }
      touches.set(ev.pointerId, local(ev));
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, k: g.view.k };
        clearTimeout(longTimer);
        if (press !== null) drop(press);
        press = null;
        return;
      }
    }
    if (ev.button !== 0) return;
    const p = local(ev);
    const h = hit(p);
    const base = { at: p, moved: false, shift: ev.shiftKey, id: ev.pointerId };
    // the node by its key: rows set again while it is dragged may put it at another place among the nodes
    if (h?.kind === 'node') press = { mode: 'node', key: g.graphNodes[h.i]!.key, ...base };
    else if (h?.kind === 'edge') press = { mode: 'edge', ...base };
    else if (ev.shiftKey) press = { mode: 'box', ...base };
    else press = { mode: 'pan', last: p, ...base };
    try { g.setPointerCapture(ev.pointerId); } catch { /* a pointer the page no longer has */ }
    if (ev.pointerType === 'touch') {
      const client = { x: ev.clientX, y: ev.clientY };
      longTimer = window.setTimeout(() => {
        if (press !== null && !press.moved) {
          press = null;
          touchMenu = performance.now();
          menu(p, client);
        }
      }, LONG_PRESS);
    }
  });

  g.addEventListener('pointermove', ev => {
    const p = local(ev);
    if (ev.pointerType === 'touch' && touches.has(ev.pointerId)) {
      touches.set(ev.pointerId, p);
      if (pinch !== null && touches.size === 2) {
        const [a, b] = [...touches.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1;
        g.zoomAt((pinch.k * d / pinch.d) / g.view.k, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
        return;
      }
    }
    if (press === null || press.id !== ev.pointerId) {
      if (ev.pointerType === 'mouse' && (ev.buttons & 1) === 0) {
        hideTip();
        tipTimer = window.setTimeout(() => showTip(p), TIP_DELAY);
      }
      return;
    }
    if (!press.moved && Math.hypot(p.x - press.at.x, p.y - press.at.y) < MOVED) return;
    press.moved = true;
    clearTimeout(longTimer);
    if (press.mode === 'node') {
      const n = g.graphNodes[g.nodeAt.get(press.key) ?? -1];
      if (n === undefined) return;
      const q = toGraph(g.view, p.x, p.y);
      n.x = q.x; n.y = q.y; n.vx = 0; n.vy = 0;
      n.pinned = true; n.fixed = true;
      g.autoFit = false;
      g.paint();
    } else if (press.mode === 'pan') {
      // as far as the pointer went since the view last followed it (the press, the first time): a fit or a zoom
      // since then stays, and the hand moves on from it
      g.view = { k: g.view.k, tx: g.view.tx + p.x - press.last.x, ty: g.view.ty + p.y - press.last.y };
      press.last = p;
      g.autoFit = false;
      g.paint();
    } else if (press.mode === 'box') {
      g.box = [press.at, p];
      g.paint();
    }
  });

  /**
   * A pointer that ends, however it ends (let go, cancelled, its capture taken away): its contact goes, and a pinch
   * with it; its press ends, with a click, a drop or a box chosen when it was let go.
   */
  const release = (ev: PointerEvent, cancel: boolean): void => {
    touches.delete(ev.pointerId);
    if (touches.size < 2) pinch = null;
    clearTimeout(longTimer);
    const pr = press;
    if (pr === null || pr.id !== ev.pointerId) return;
    press = null;
    if (cancel) { drop(pr); return; }
    const p = local(ev);
    if (!pr.moved) { click(pr.at, pr.shift); return; }
    if (pr.mode === 'node') g.changed();
    else if (pr.mode === 'box') {
      const idx = inBox(g.view, pr.at, p, g.graphNodes, g.nodeShown);
      g.box = null;
      g.choose(idx.map(i => ({ kind: 'node' as const, key: g.graphNodes[i]!.key })));
    }
  };
  g.addEventListener('pointerup', ev => release(ev, false));
  g.addEventListener('pointercancel', ev => release(ev, true));
  // the capture taken away before the pointer is let go: it may be let go outside the graph, unheard
  g.addEventListener('lostpointercapture', ev => release(ev, true));
  g.addEventListener('pointerleave', hideTip);

  g.addEventListener('dblclick', ev => {
    const h = hit(local(ev));
    if (h?.kind === 'node') g.expand(h.i);
  });

  g.addEventListener('contextmenu', ev => {
    ev.preventDefault();
    if (performance.now() - keyMenu < 600) return; // the menu key opened it already
    // a long press: some systems send this too, before or after the graph's own long press opens the menu
    if (press !== null && touches.has(press.id)) {
      if (press.moved) return; // a drag goes on
      clearTimeout(longTimer);
      const at = press.at;
      press = null;
      touchMenu = performance.now();
      menu(at, { x: ev.clientX, y: ev.clientY });
      return;
    }
    if (performance.now() - touchMenu < 1000 || (ev as PointerEvent).pointerType === 'touch') return;
    // the menu key on some systems sends only this, with the pointer nowhere
    if (ev.button !== 2 && focusIndex() >= 0) { keyMenuOnFocus(); return; }
    menu(local(ev), { x: ev.clientX, y: ev.clientY });
  });

  g.addEventListener('wheel', ev => {
    ev.preventDefault();
    hideTip();
    const p = local(ev);
    const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
    // a notch of the wheel zooms by about a seventh; a long flick, many events, each no more
    g.zoomAt(Math.exp(Math.max(-0.14, Math.min(0.14, -ev.deltaY * unit * 0.002))), p.x, p.y);
  }, { passive: false });

  // ---------- the keyboard ----------

  /** The focused node, if it is there and shown; -1 if not (an arrow then takes the node nearest the middle). */
  const focusIndex = (): number => {
    const i = g.focusKey === null ? -1 : g.nodeAt.get(g.focusKey) ?? -1;
    return i >= 0 && g.nodeShown(i) ? i : -1;
  };
  const setFocus = (i: number): void => {
    g.focusKey = g.graphNodes[i]!.key;
    // keep it on the screen
    const p = g.screenOf(i);
    if (p.x < 0 || p.y < 0 || p.x > g.clientWidth || p.y > g.clientHeight) {
      g.view = { k: g.view.k, tx: g.view.tx + g.clientWidth / 2 - p.x, ty: g.view.ty + g.clientHeight / 2 - p.y };
    }
    g.announce(g.focusKey);
    g.paint();
  };
  /** With no node focused, the first arrow takes the one nearest the middle of the face. */
  const middle = (): number => {
    let best = -1, bestD = Infinity;
    g.graphNodes.forEach((_, i) => {
      if (!g.nodeShown(i)) return;
      const p = g.screenOf(i);
      const d = Math.hypot(p.x - g.clientWidth / 2, p.y - g.clientHeight / 2);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  };
  const keyMenuOnFocus = (): void => {
    const i = focusIndex();
    if (i < 0) return;
    const n = g.graphNodes[i]!;
    const p = g.screenOf(i);
    const r = g.getBoundingClientRect();
    const c: Chosen = { kind: 'node', key: n.key };
    g.choose(g.chosen.some(x => same(x, c)) ? g.chosen : [c]);
    g.menuAt(r.left + p.x, r.top + p.y);
  };

  const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  g.addEventListener('keydown', ev => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const arrow = ARROWS[ev.key];
    if (arrow !== undefined) {
      ev.preventDefault();
      const i = focusIndex();
      if (i < 0) {
        const m = middle();
        if (m >= 0) setFocus(m);
        return;
      }
      // directions on the screen: the graph's own y goes down as the screen's does
      const j = nearestToward(g.graphNodes[i]!, arrow[0], arrow[1], g.graphNodes, g.nodeShown);
      if (j >= 0) setFocus(j); else g.announce(g.focusKey!);
      return;
    }
    switch (ev.key) {
      case ' ': {
        ev.preventDefault();
        const i = focusIndex();
        if (i < 0) return;
        const c: Chosen = { kind: 'node', key: g.graphNodes[i]!.key };
        if (!ev.shiftKey) g.choose([c]);
        else g.choose(g.chosen.some(x => same(x, c)) ? g.chosen.filter(x => !same(x, c)) : [...g.chosen, c]);
        return;
      }
      case 'Enter': {
        const i = focusIndex();
        if (i < 0) return;
        ev.preventDefault();
        g.expand(i);
        return;
      }
      case 'Escape':
        if (g.chosen.length === 0) return;
        ev.preventDefault();
        g.choose([]);
        return;
      case 'ContextMenu':
        ev.preventDefault();
        keyMenu = performance.now();
        keyMenuOnFocus();
        return;
      case 'F10':
        if (!ev.shiftKey) return;
        ev.preventDefault();
        keyMenu = performance.now();
        keyMenuOnFocus();
        return;
      case '+': case '=':
        ev.preventDefault();
        g.zoomAt(1.25, g.clientWidth / 2, g.clientHeight / 2);
        return;
      case '-': case '_':
        ev.preventDefault();
        g.zoomAt(0.8, g.clientWidth / 2, g.clientHeight / 2);
        return;
      case '0':
        ev.preventDefault();
        g.fitAll();
        g.paint();
        return;
    }
  });
  g.addEventListener('focus', () => g.paint());
  g.addEventListener('blur', () => { hideTip(); g.paint(); });
}
