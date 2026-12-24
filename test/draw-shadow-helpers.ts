// Shared helpers for the shadow spec tests (draw-shadow-spec, draw-shadow-tween-spec): drawSvg on a source
// string, and the filter a shape is drawn through, read as the SVG filter graph a renderer follows.

import assert from 'node:assert/strict';
import { load } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';

export type { El };
export type Spread = { x: number; y: number };
export const block = (src: string) => load(`[${src}]`).s.data[0]!;
export const draw = (src: string, spread: Spread = { x: 1, y: 1 }, ids = 'tb-draw') => drawSvg(block(src), spread, ids);

export function all(els: El[]): El[] {
  const out: El[] = [];
  const walk = (es: El[]): void => { for (const e of es) { out.push(e); walk(e.kids); } };
  walk(els);
  return out;
}

export const NOT_SHAPES = ['defs', 'g', 'clipPath', 'filter', 'stop', 'linearGradient', 'radialGradient', 'mask'];
export const shapes = (els: El[]) => all(els).filter(e => !NOT_SHAPES.includes(e.tag) && !e.tag.startsWith('fe'));
export const filters = (els: El[]) => all(els).filter(e => e.tag === 'filter');

export function ref(v: string | undefined): string | null {
  const m = /^url\(#([^)]+)\)$/.exec((v ?? '').trim());
  return m ? m[1]! : null;
}

/** The ancestors of an element, outermost first. */
export function path(els: El[], target: El): El[] | null {
  for (const e of els) {
    if (e === target) return [];
    const p = path(e.kids, target);
    if (p) return [e, ...p];
  }
  return null;
}

/** The filter a shape is drawn through, on itself or a group around it; null when none. */
export function filterOf(els: El[], shape: El): El | null {
  const chain = [...(path(els, shape) ?? []), shape];
  const withF = chain.filter(e => ref(e.attrs.filter));
  if (withF.length === 0) return null;
  assert.equal(withF.length, 1, 'one filter per shape, not nested ones (they would compound)');
  const id = ref(withF[0]!.attrs.filter)!;
  const f = filters(els).find(x => x.attrs.id === id);
  assert.ok(f, `filter #${id} is defined in the drawing`);
  return f;
}

export interface Cast {
  dx: number; dy: number; blur: number;
  /** + grows (dilate), - shrinks (erode), 0 neither. */
  spread: number;
  color: string; alpha: number;
  inset: boolean;
}

/** A flood color as meaning: its color and how much of it shows, unwrapping a mix with transparent. */
export function flood(f: El): { color: string; alpha: number } {
  let color = (f.attrs['flood-color'] ?? 'black').trim();
  let alpha = f.attrs['flood-opacity'] !== undefined ? Number(f.attrs['flood-opacity']) : 1;
  const mix = /^color-mix\(\s*in\s+[a-z]+\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*transparent\s*\)$/.exec(color);
  if (mix) { color = mix[1]!; alpha *= Number(mix[2]) / 100; }
  return { color, alpha };
}

/**
 * Reads a filter as what it paints: SourceGraphic in the order of its feMerge, and for every other
 * merged layer, the shadow its primitives make (followed back through in/in2 as SVG does).
 */
export function readFilter(f: El): { layers: (Cast | 'shape')[] } {
  const prims = f.kids.filter(k => k.tag.startsWith('fe'));
  const byResult = new Map<string, El>();
  const prevOf = new Map<El, El | null>();
  let prev: El | null = null;
  for (const p of prims) { prevOf.set(p, prev); if (p.attrs.result) byResult.set(p.attrs.result, p); prev = p; }
  const input = (p: El, name: string | undefined): El | string | null => {
    if (name === 'SourceGraphic' || name === 'SourceAlpha') return name;
    if (name !== undefined) { const r = byResult.get(name); assert.ok(r, `filter input ${name} is a result of an earlier primitive`); return r; }
    return prevOf.get(p) ?? 'SourceGraphic';
  };
  const read = (start: El): Cast => {
    const c: Cast = { dx: 0, dy: 0, blur: 0, spread: 0, color: '', alpha: 1, inset: false };
    const seen = new Set<El>();
    let clippedInside = false, flooded = false;
    const walk = (p: El | string | null): void => {
      if (p === null || typeof p === 'string' || seen.has(p)) return;
      seen.add(p);
      if (p.tag === 'feOffset') { c.dx += Number(p.attrs.dx ?? 0); c.dy += Number(p.attrs.dy ?? 0); }
      if (p.tag === 'feGaussianBlur') c.blur = Math.max(c.blur, Number((p.attrs.stdDeviation ?? '0').split(/\s+/)[0]));
      if (p.tag === 'feDropShadow') {
        c.dx += Number(p.attrs.dx ?? 2); c.dy += Number(p.attrs.dy ?? 2);
        c.blur = Number(p.attrs.stdDeviation ?? 2);
        const fl = flood(p); c.color = fl.color; c.alpha = fl.alpha; flooded = true;
      }
      if (p.tag === 'feMorphology') {
        const r = Number(p.attrs.radius ?? 0);
        c.spread += p.attrs.operator === 'dilate' ? r : -r;
      }
      if (p.tag === 'feFlood' && !flooded) {
        // the flood that colors the shadow: the one with an opacity, or the first met
        const fl = flood(p);
        if (c.color === '' || p.attrs['flood-opacity'] !== undefined) { c.color = fl.color; c.alpha = fl.alpha; }
      }
      if (p.tag === 'feComposite' && p.attrs.operator === 'in' && p.attrs.in2 === 'SourceAlpha') clippedInside = true;
      walk(input(p, p.attrs.in));
      if (p.attrs.in2 !== undefined) walk(input(p, p.attrs.in2));
    };
    walk(start);
    c.inset = clippedInside;
    return c;
  };
  const merge = prims.find(p => p.tag === 'feMerge');
  if (!merge) {
    // one primitive chain, e.g. feDropShadow: the shadow under the shape
    const last = prims[prims.length - 1]!;
    return { layers: last.tag === 'feDropShadow' ? [read(last), 'shape'] : [read(last)] };
  }
  const layers = merge.kids.filter(k => k.tag === 'feMergeNode').map(n => {
    if (n.attrs.in === 'SourceGraphic') return 'shape' as const;
    const p = input(merge, n.attrs.in);
    assert.ok(p && typeof p !== 'string', `merge node ${n.attrs.in} is a shadow`);
    return read(p);
  });
  return { layers };
}

/** The shadows of a shape, as painted bottom to top, with 'shape' where the shape itself is painted. */
export function castOf(els: El[], shape: El): (Cast | 'shape')[] {
  const f = filterOf(els, shape);
  return f ? readFilter(f).layers : ['shape'];
}
export const casts = (layers: (Cast | 'shape')[]) => layers.filter((l): l is Cast => l !== 'shape');

export function ok(src: string, spread?: Spread, ids?: string) {
  const r = draw(src, spread, ids);
  assert.equal(r.error, null, `${src} draws without an error: ${r.error}`);
  return r.kids;
}
/** The single shadow on the first shape of a drawing. */
export function one(src: string, spread?: Spread): Cast {
  const k = ok(src, spread);
  const c = casts(castOf(k, shapes(k)[0]!));
  assert.equal(c.length, 1, `${src} casts one shadow`);
  return c[0]!;
}
export const near = (a: number, b: number, msg: string, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} is not ${b}`);
/** A color word as the plain fill-pen paints it, so the test learns no CSS name of its own. */
export function plainColor(word: string): string {
  const k = ok(`fill-pen ${word} box 0x0 1x1`);
  return shapes(k)[0]!.attrs.fill!;
}
