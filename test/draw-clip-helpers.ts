// Shared helpers for the clip spec tests (draw-clip-spec): the SVG a drawing makes, read as a renderer reads it.
// A point of the drawing shows a shape when the shape's geometry covers it and every clip-path on the shape or
// a group around it lets it through: clip-path urls are resolved, clipPath children are unioned, each with its
// own transform, clip-rule and nested clip-path, all in the user space of the element that uses the clip.

import assert from 'node:assert/strict';
import { times, inverse, IDENTITY, type Matrix } from '../src/host/draw-matrix.ts';
import { all, block, draw, path, ref, shapes as anyShapes, type El, type Spread } from './draw-shadow-helpers.ts';

export { all, block, draw, path, ref, type El, type Spread };
/** The shapes a drawing paints: none of those inside defs (clipPath children are geometry, not paint). */
export const shapes = (els: El[]): El[] => anyShapes(els.filter(e => e.tag !== 'defs'));
export type Pt = [number, number];

export const apply = (m: Matrix, p: Pt): Pt => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
const det = (m: Matrix) => m[0] * m[3] - m[1] * m[2];
const nums = (s: string) => (s.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);

/** An SVG transform attribute as one matrix (the list applies right to left, as nested groups do). */
export function parseTransform(t: string | undefined): Matrix {
  let m: Matrix = IDENTITY;
  if (!t) return m;
  for (const [, fn, args] of t.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = nums(args!);
    let n: Matrix;
    switch (fn) {
      case 'matrix': n = a as Matrix; break;
      case 'translate': n = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0]; break;
      case 'scale': n = [a[0]!, 0, 0, a[1] ?? a[0]!, 0, 0]; break;
      case 'rotate': {
        const r = (a[0]! * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
        const turn: Matrix = [c, s, -s, c, 0, 0];
        n = a.length >= 3 ? times(times([1, 0, 0, 1, a[1]!, a[2]!], turn), [1, 0, 0, 1, -a[1]!, -a[2]!]) : turn;
        break;
      }
      default: throw new Error(`transform ${fn} is not read by this test`);
    }
    m = times(m, n);
  }
  return m;
}

/** Point back into a space; null when the space is squashed flat (nothing in it covers any point). */
function back(m: Matrix, p: Pt): Pt | null {
  if (Math.abs(det(m)) < 1e-300) return null;
  return apply(inverse(m), p);
}

/** The polygons of a path's d (straight segments; curves by their end points), one per subpath. */
function pathPolys(d: string): Pt[][] {
  const polys: Pt[][] = [];
  let cur: Pt[] = [], x = 0, y = 0, sx = 0, sy = 0;
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  let i = 0, cmd = '';
  const num = () => Number(toks[i++]);
  const close = () => { if (cur.length) polys.push(cur); cur = []; };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i]!)) cmd = toks[i++]!;
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case 'M': close(); x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num(); sx = x; sy = y; cur.push([x, y]); cmd = rel ? 'l' : 'L'; break;
      case 'L': x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num(); cur.push([x, y]); break;
      case 'H': x = (rel ? x : 0) + num(); cur.push([x, y]); break;
      case 'V': y = (rel ? y : 0) + num(); cur.push([x, y]); break;
      case 'C': num(); num(); num(); num(); x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num(); cur.push([x, y]); break;
      case 'S': case 'Q': num(); num(); x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num(); cur.push([x, y]); break;
      case 'T': x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num(); cur.push([x, y]); break;
      case 'A': num(); num(); num(); num(); num(); x = (rel ? x : 0) + num(); y = (rel ? y : 0) + num(); cur.push([x, y]); break;
      case 'Z': x = sx; y = sy; close(); break;
      default: throw new Error(`path command ${cmd} is not read by this test`);
    }
  }
  close();
  return polys;
}

/** Winding number of a point around polygons, for nonzero and evenodd. */
function winding(polys: Pt[][], p: Pt): number {
  let w = 0;
  for (const poly of polys) {
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k]!, b = poly[(k + 1) % poly.length]!;
      if (a[1] <= p[1]) { if (b[1] > p[1] && cross(a, b, p) > 0) w++; } else if (b[1] <= p[1] && cross(a, b, p) < 0) w--;
    }
  }
  return w;
}
const cross = (a: Pt, b: Pt, p: Pt) => (b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1]);
const inRule = (polys: Pt[][], p: Pt, rule: string | undefined) => {
  const w = winding(polys, p);
  return rule === 'evenodd' ? Math.abs(w) % 2 === 1 : w !== 0;
};
function segDist(a: Pt, b: Pt, p: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Whether a shape's own geometry (fill area, or a line's stroke) covers a point in its own space. */
export function geometryCovers(e: El, p: Pt, rule?: string): boolean {
  const a = e.attrs, n = (k: string) => Number(a[k] ?? 0);
  switch (e.tag) {
    case 'rect': {
      const w = n('width'), h = n('height');
      if (!(w > 0 && h > 0)) return false;
      return p[0] >= n('x') && p[0] <= n('x') + w && p[1] >= n('y') && p[1] <= n('y') + h;
    }
    case 'circle': return n('r') > 0 && Math.hypot(p[0] - n('cx'), p[1] - n('cy')) <= n('r');
    case 'ellipse': {
      const rx = n('rx'), ry = n('ry');
      return rx > 0 && ry > 0 && ((p[0] - n('cx')) / rx) ** 2 + ((p[1] - n('cy')) / ry) ** 2 <= 1;
    }
    case 'polygon': case 'path': {
      const polys = e.tag === 'path' ? pathPolys(a.d ?? '') : [chunk(nums(a.points ?? ''))];
      return inRule(polys, p, rule ?? a['clip-rule'] ?? a['fill-rule']);
    }
    case 'polyline': case 'line': {
      const pts = e.tag === 'line' ? [[n('x1'), n('y1')], [n('x2'), n('y2')]] as Pt[] : chunk(nums(a.points ?? ''));
      const half = Number(a['stroke-width'] ?? 1) / 2;
      for (let k = 0; k + 1 < pts.length; k++) if (segDist(pts[k]!, pts[k + 1]!, p) <= half) return true;
      return false;
    }
    case 'text': {
      // the text's top-left corner and a little box to its right and below: enough to sample where it starts
      const size = Number(a['font-size'] ?? 15);
      return p[0] >= n('x') && p[0] <= n('x') + size * 0.6 * (e.text ?? '').length && p[1] >= n('y') && p[1] <= n('y') + size;
    }
    default: return false;
  }
}
const chunk = (a: number[]): Pt[] => { const o: Pt[] = []; for (let k = 0; k + 1 < a.length; k += 2) o.push([a[k]!, a[k + 1]!]); return o; };

/** The clipPath an url names in this drawing; failing when it names none. */
function clipPathOf(els: El[], url: string): El {
  const id = ref(url);
  assert.ok(id, `clip-path ${url} is an url`);
  const cp = all(els).find(e => e.attrs.id === id);
  assert.ok(cp, `clip-path url(#${id}) names an element of this drawing`);
  assert.equal(cp.tag, 'clipPath', `#${id} is a clipPath`);
  return cp;
}

/** Whether a clipPath lets a point (in the user space of the element using it) through. */
export function clipLets(els: El[], url: string, p: Pt, depth = 0): boolean {
  assert.ok(depth < 50, 'clip-path references do not loop');
  const cp = clipPathOf(els, url);
  if (cp.attrs.clipPathUnits === 'objectBoundingBox') throw new Error('objectBoundingBox clips are not read by this test');
  if (cp.attrs['clip-path'] && !clipLets(els, cp.attrs['clip-path'], p, depth + 1)) return false;
  const q = back(parseTransform(cp.attrs.transform), p);
  if (!q) return false;
  for (const c of cp.kids) {
    // only shapes, text and use count in a clipPath; anything else adds nothing, as a renderer does
    if (!['rect', 'circle', 'ellipse', 'polygon', 'path', 'polyline', 'line', 'text'].includes(c.tag)) continue;
    if (['polyline', 'line'].includes(c.tag)) continue; // lines have no fill area to clip with
    const r = back(parseTransform(c.attrs.transform), q);
    if (!r) continue;
    if (!geometryCovers(c, r, c.attrs['clip-rule'] ?? cp.attrs['clip-rule'] ?? 'nonzero')) continue;
    if (c.attrs['clip-path'] && !clipLets(els, c.attrs['clip-path'], r, depth + 1)) continue;
    return true;
  }
  return false;
}

/** Whether the clips on a shape and the groups around it let a point of the drawing (root space) through. */
export function clipsLet(els: El[], shape: El, p: Pt): boolean {
  const chain = [...(path(els, shape) ?? []), shape];
  let m: Matrix = IDENTITY;
  for (const e of chain) {
    m = times(m, parseTransform(e.attrs.transform));
    if (e.attrs['clip-path']) {
      const q = back(m, p);
      if (!q || !clipLets(els, e.attrs['clip-path'], q)) return false;
    }
  }
  return true;
}

/** Whether a shape's geometry covers a point of the drawing, through its transforms. */
export function covers(els: El[], shape: El, p: Pt): boolean {
  const chain = [...(path(els, shape) ?? []), shape];
  const m = chain.reduce<Matrix>((acc, e) => times(acc, parseTransform(e.attrs.transform)), IDENTITY);
  const q = back(m, p);
  return q !== null && geometryCovers(shape, q);
}

/** Whether a shape shows at a point of the drawing. */
export const showsAt = (els: El[], shape: El, p: Pt) => covers(els, shape, p) && clipsLet(els, shape, p);
/** The shapes that show at a point, bottom first. */
export const seenAt = (els: El[], p: Pt) => shapes(els).filter(s => showsAt(els, s, p));

export function ok(src: string, spread?: Spread, ids?: string): El[] {
  const r = draw(src, spread, ids);
  assert.equal(r.error, null, `${src} draws without an error: ${r.error}`);
  valid(r.kids, src);
  return r.kids;
}

/** Every clip-path url resolves inside the drawing, and ids are unique. */
export function valid(els: El[], what: string): void {
  const ids = all(els).map(e => e.attrs.id).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, `${what}: ids unique: ${ids.join(' ')}`);
  for (const e of all(els)) if (e.attrs['clip-path']) clipPathOf(els, e.attrs['clip-path']);
}

/** Whether anything shows at a point of a drawing given as source. */
export const anyAt = (src: string, p: Pt, spread?: Spread) => seenAt(ok(src, spread), p).length > 0;

/**
 * Checks a drawing on a grid of points (half-unit offsets, so no point falls on an edge of a whole-unit box):
 * where a shape covers the point, it shows exactly when `want` says so.
 */
export function region(src: string | El[], want: (p: Pt) => boolean, opts: { from?: Pt; to?: Pt; step?: number; spread?: Spread; shape?: number } = {}): void {
  const els = typeof src === 'string' ? ok(src, opts.spread) : src;
  const what = typeof src === 'string' ? src : 'drawing';
  const s = shapes(els)[opts.shape ?? 0];
  assert.ok(s, `${what}: has a shape`);
  const [x0, y0] = opts.from ?? [0, 0], [x1, y1] = opts.to ?? [100, 100], step = opts.step ?? 5;
  let yes = 0, no = 0;
  const bad: string[] = [];
  for (let x = x0 + step / 2 - 0.25; x < x1; x += step) for (let y = y0 + step / 2 - 0.25; y < y1; y += step) {
    const p: Pt = [x, y];
    if (!covers(els, s, p)) continue;
    const got = clipsLet(els, s, p), exp = want(p);
    if (got) yes++; else no++;
    if (got !== exp && bad.length < 6) bad.push(`${x}x${y} ${got ? 'shows' : 'hidden'}, should be ${exp ? 'shown' : 'hidden'}`);
  }
  assert.deepEqual(bad, [], `${what}: ${bad.join('; ')}`);
  assert.ok(yes + no > 0, `${what}: the shape covers some of the points checked`);
}

/** An axis-aligned box from two corners in either order, as a set of points; zero size holds none. */
export function inBox(a: Pt, b: Pt): (p: Pt) => boolean {
  const [l, r] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [t, u] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return p => p[0] > l && p[0] < r && p[1] > t && p[1] < u;
}
