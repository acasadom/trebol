// Where things are on the screen: the view (graph units to CSS pixels), the curve each edge takes, and what is
// under a point, in a box, or nearest in a direction. Pure.

import type { GNode, GEdge } from './model.ts';

export interface View { k: number; tx: number; ty: number }
export interface Pt { x: number; y: number }

export const toScreen = (v: View, x: number, y: number): Pt => ({ x: x * v.k + v.tx, y: y * v.k + v.ty });
export const toGraph = (v: View, x: number, y: number): Pt => ({ x: (x - v.tx) / v.k, y: (y - v.ty) / v.k });

/** The space between the curves of edges that join the same two nodes, in graph units. */
const BEND = 22;

/**
 * An edge's path in graph units: a quadratic curve from the rim of its `from` node to the rim of its `to` node
 * (control point c), or a loop for an edge to its own node: a circle of radius lr around (lx, ly).
 */
export type Path =
  | { loop: false; a: Pt; c: Pt; b: Pt; mid: Pt }
  | { loop: true; lx: number; ly: number; lr: number; mid: Pt; end: Pt; dir: Pt };

export function pathOf(e: GEdge, nodes: GNode[]): Path {
  const s = nodes[e.s]!, t = nodes[e.t]!;
  if (e.s === e.t) {
    const lr = s.r * 0.7 + e.loop * 7 + 6;
    const lx = s.x, ly = s.y - s.r - lr * 0.6;
    // where the loop comes back into the node, on its right side, and which way it points there
    const ang = Math.PI / 2 - 0.9;
    const end = { x: lx + lr * Math.cos(ang), y: ly + lr * Math.sin(ang) };
    return { loop: true, lx, ly, lr, mid: { x: lx, y: ly - lr }, end, dir: { x: -Math.sin(ang), y: Math.cos(ang) } };
  }
  const dx = t.x - s.x, dy = t.y - s.y;
  const len = Math.hypot(dx, dy) || 1;
  // the bend is measured across the pair in one order, so edges both ways do not lie on each other
  const sign = e.s < e.t ? 1 : -1;
  const nx = (-dy / len) * sign, ny = (dx / len) * sign;
  const off = e.bend * BEND;
  const c = { x: (s.x + t.x) / 2 + nx * off * 2, y: (s.y + t.y) / 2 + ny * off * 2 };
  const toward = (from: GNode, p: Pt): Pt => {
    const ux = p.x - from.x, uy = p.y - from.y, l = Math.hypot(ux, uy) || 1;
    return { x: from.x + (ux / l) * from.r, y: from.y + (uy / l) * from.r };
  };
  const a = toward(s, c), b = toward(t, c);
  const mid = { x: 0.25 * a.x + 0.5 * c.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * c.y + 0.25 * b.y };
  return { loop: false, a, c, b, mid };
}

/** Points along a path, in graph units, for hit tests. */
export function samples(p: Path, n = 12): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (p.loop) {
      const ang = t * 2 * Math.PI;
      out.push({ x: p.lx + p.lr * Math.cos(ang), y: p.ly + p.lr * Math.sin(ang) });
    } else {
      const u = 1 - t;
      out.push({ x: u * u * p.a.x + 2 * u * t * p.c.x + t * t * p.b.x, y: u * u * p.a.y + 2 * u * t * p.c.y + t * t * p.b.y });
    }
  }
  return out;
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export type Hit = { kind: 'node'; i: number } | { kind: 'edge'; i: number } | null;

/**
 * What is under a point of the screen: the topmost node within its rim (and a little more), else the nearest
 * edge within a few pixels. `shown` says which nodes and edges are drawn.
 */
export function hitAt(v: View, sx: number, sy: number, nodes: GNode[], edges: GEdge[], nodeShown: (i: number) => boolean, edgeShown: (i: number) => boolean): Hit {
  const g = toGraph(v, sx, sy);
  const slack = 3 / v.k;
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (!nodeShown(i)) continue;
    const n = nodes[i]!;
    if (Math.hypot(g.x - n.x, g.y - n.y) <= n.r + slack) return { kind: 'node', i };
  }
  const reach = 6 / v.k;
  let best = -1, bestD = reach;
  for (let i = 0; i < edges.length; i++) {
    if (!edgeShown(i)) continue;
    const e = edges[i]!;
    const s = nodes[e.s]!, t = nodes[e.t]!;
    // a quick box test first: most edges are far from the point
    const pad = reach + BEND * 2 * Math.abs(e.bend) + (e.s === e.t ? s.r * 3 + e.loop * 14 + 20 : 0);
    if (g.x < Math.min(s.x, t.x) - pad || g.x > Math.max(s.x, t.x) + pad || g.y < Math.min(s.y, t.y) - pad || g.y > Math.max(s.y, t.y) + pad) continue;
    const pts = samples(pathOf(e, nodes));
    for (let j = 1; j < pts.length; j++) {
      const d = segDist(g, pts[j - 1]!, pts[j]!);
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  return best >= 0 ? { kind: 'edge', i: best } : null;
}

/** The nodes whose centres are inside a box of the screen. */
export function inBox(v: View, a: Pt, b: Pt, nodes: GNode[], shown: (i: number) => boolean): number[] {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  const out: number[] = [];
  nodes.forEach((n, i) => {
    if (!shown(i)) return;
    const p = toScreen(v, n.x, n.y);
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) out.push(i);
  });
  return out;
}

/**
 * The node nearest `from` in a direction (dx, dy one of the four unit steps): among those within 45 degrees of it,
 * the one nearest, the part across the direction counted double. -1 when there is none.
 */
export function nearestToward(from: GNode, dx: number, dy: number, nodes: GNode[], shown: (i: number) => boolean): number {
  let best = -1, bestD = Infinity;
  nodes.forEach((n, i) => {
    if (n === from || !shown(i)) return;
    const ax = n.x - from.x, ay = n.y - from.y;
    const along = ax * dx + ay * dy, across = Math.abs(ax * dy - ay * dx);
    if (along <= 0 || across > along) return;
    const d = along + 2 * across;
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

/** The view that shows the box of graph units (x0, y0)-(x1, y1) in a face w by h pixels, with room around. */
export function fitView(x0: number, y0: number, x1: number, y1: number, w: number, h: number, pad = 36): View {
  const bw = Math.max(x1 - x0, 1), bh = Math.max(y1 - y0, 1);
  let k = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh);
  if (!Number.isFinite(k) || k <= 0) k = 1;
  k = Math.max(0.02, Math.min(2, k));
  return { k, tx: w / 2 - ((x0 + x1) / 2) * k, ty: h / 2 - ((y0 + y1) / 2) * k };
}
