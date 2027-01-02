// Draws the graph on a 2D canvas in the theme's colors. With many nodes on the screen, or zoomed far out, it
// leaves out first the captions and then the arrowheads, so it stays smooth.

import type { GNode, GEdge } from './model.ts';
import { pathOf, toScreen, type View, type Pt } from './geometry.ts';

/** What one drawing needs besides the nodes and edges. */
export interface Scene {
  view: View;
  w: number;
  h: number;
  nodes: GNode[];
  edges: GEdge[];
  nodeShown: (i: number) => boolean;
  edgeShown: (i: number) => boolean;
  /** Dimmed: something is highlighted and this is not. */
  nodeDim: (i: number) => boolean;
  edgeDim: (i: number) => boolean;
  chosenNodes: Set<number>;
  chosenEdges: Set<number>;
  focus: number;
  showFocus: boolean;
  box: [Pt, Pt] | null;
  empty: string;
  /** A color word (or '' for quiet, 'c:word' for a picked one) as CSS. */
  color: (word: string, quiet: string) => string;
  theme: { text: string; muted: string; quiet: string; edge: string; focus: string; font: string; bg: string };
}

const DIM = 0.2;
const ELLIPSIS = '…';

function cut(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const m = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, m) + ELLIPSIS).width <= max) lo = m; else hi = m - 1;
  }
  return text.slice(0, lo) + ELLIPSIS;
}

export function draw(ctx: CanvasRenderingContext2D, sc: Scene): void {
  const { view: v, nodes, edges, theme } = sc;
  ctx.clearRect(0, 0, sc.w, sc.h);
  const onScreen = (p: Pt, r: number): boolean => p.x > -r && p.y > -r && p.x < sc.w + r && p.y < sc.h + r;
  let visible = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (sc.nodeShown(i) && onScreen(toScreen(v, nodes[i]!.x, nodes[i]!.y), nodes[i]!.r * v.k)) visible++;
  }
  if (visible === 0 && sc.empty !== '' && nodes.every((_, i) => !sc.nodeShown(i))) {
    ctx.fillStyle = theme.muted;
    ctx.font = `14px ${theme.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cut(ctx, sc.empty, sc.w - 32), sc.w / 2, sc.h / 2);
    return;
  }
  let shownEdges = 0;
  for (let i = 0; i < edges.length; i++) if (sc.edgeShown(i)) shownEdges++;
  const captions = visible <= 300 && v.k >= 0.45;
  const heads = shownEdges <= 3000 && v.k >= 0.3;
  const edgeCaptions = captions && shownEdges <= 300;
  ctx.save();
  // edges, in batches of one color and one dimness
  const batches = new Map<string, number[]>();
  for (let i = 0; i < edges.length; i++) {
    if (!sc.edgeShown(i)) continue;
    const key = `${edges[i]!.color}|${sc.edgeDim(i) ? 1 : 0}|${sc.chosenEdges.has(i) ? 1 : 0}`;
    (batches.get(key) ?? batches.set(key, []).get(key)!).push(i);
  }
  ctx.lineCap = 'round';
  for (const [key, list] of batches) {
    const [word, dim, chosen] = key.split('|');
    const css = sc.color(word!, theme.edge);
    ctx.globalAlpha = dim === '1' ? DIM : 1;
    ctx.strokeStyle = css;
    ctx.fillStyle = css;
    ctx.lineWidth = chosen === '1' ? 3.5 : 1.6;
    ctx.beginPath();
    const tips: Array<[Pt, Pt]> = [];
    for (const i of list) {
      const p = pathOf(edges[i]!, nodes);
      if (p.loop) {
        const c = toScreen(v, p.lx, p.ly);
        ctx.moveTo(c.x + p.lr * v.k, c.y);
        ctx.arc(c.x, c.y, p.lr * v.k, 0, 2 * Math.PI);
        tips.push([toScreen(v, p.end.x, p.end.y), p.dir]);
      } else {
        const a = toScreen(v, p.a.x, p.a.y), c = toScreen(v, p.c.x, p.c.y), b = toScreen(v, p.b.x, p.b.y);
        ctx.moveTo(a.x, a.y);
        if (edges[i]!.bend === 0) ctx.lineTo(b.x, b.y); else ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
        const dx = b.x - c.x, dy = b.y - c.y, l = Math.hypot(dx, dy) || 1;
        tips.push([b, { x: dx / l, y: dy / l }]);
      }
    }
    ctx.stroke();
    if (heads) {
      ctx.beginPath();
      const size = Math.max(5, Math.min(10, 8 * Math.sqrt(v.k)));
      for (const [b, d] of tips) {
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - d.x * size - d.y * size * 0.5, b.y - d.y * size + d.x * size * 0.5);
        ctx.lineTo(b.x - d.x * size + d.y * size * 0.5, b.y - d.y * size - d.x * size * 0.5);
        ctx.closePath();
      }
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  if (edgeCaptions) {
    ctx.font = `11px ${theme.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i]!;
      if (!sc.edgeShown(i) || e.caption === '') continue;
      const p = pathOf(e, nodes);
      const m = toScreen(v, p.mid.x, p.mid.y);
      if (!onScreen(m, 60)) continue;
      ctx.globalAlpha = sc.edgeDim(i) ? DIM : 1;
      ctx.fillStyle = theme.muted;
      ctx.fillText(cut(ctx, e.caption, 110), m.x, m.y - 3);
    }
    ctx.globalAlpha = 1;
  }
  // nodes, in batches of one color
  const byColor = new Map<string, number[]>();
  for (let i = 0; i < nodes.length; i++) {
    if (!sc.nodeShown(i)) continue;
    const key = `${nodes[i]!.color}|${sc.nodeDim(i) ? 1 : 0}`;
    (byColor.get(key) ?? byColor.set(key, []).get(key)!).push(i);
  }
  for (const [key, list] of byColor) {
    const [word, dim] = key.split('|');
    ctx.globalAlpha = dim === '1' ? DIM : 1;
    ctx.fillStyle = sc.color(word!, theme.quiet);
    ctx.beginPath();
    for (const i of list) {
      const n = nodes[i]!;
      const p = toScreen(v, n.x, n.y), r = Math.max(1.5, n.r * v.k);
      if (!onScreen(p, r)) continue;
      ctx.moveTo(p.x + r, p.y);
      ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // what is chosen has a ring in the color of the text, the focused node the theme's focus ring
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.text;
  for (const i of sc.chosenNodes) {
    if (!sc.nodeShown(i)) continue;
    const n = nodes[i]!, p = toScreen(v, n.x, n.y);
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.5, n.r * v.k) + 3, 0, 2 * Math.PI);
    ctx.stroke();
  }
  if (sc.showFocus && sc.focus >= 0 && sc.focus < nodes.length && sc.nodeShown(sc.focus)) {
    const n = nodes[sc.focus]!, p = toScreen(v, n.x, n.y);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = theme.focus;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.5, n.r * v.k) + 7, 0, 2 * Math.PI);
    ctx.stroke();
  }
  if (captions) {
    ctx.font = `12px ${theme.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = theme.text;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      if (!sc.nodeShown(i) || n.caption === '') continue;
      const p = toScreen(v, n.x, n.y), r = n.r * v.k;
      if (!onScreen(p, r + 80)) continue;
      ctx.globalAlpha = sc.nodeDim(i) ? DIM : 1;
      ctx.fillText(cut(ctx, n.caption, 120), p.x, p.y + r + 4);
    }
    ctx.globalAlpha = 1;
  }
  if (sc.box) {
    const [a, b] = sc.box;
    ctx.lineWidth = 1;
    ctx.strokeStyle = theme.focus;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    ctx.setLineDash([]);
  }
  ctx.restore();
}
