// --- drawings and charts ---------------------------------------------------------------

import { K, strictEqual, copyDeep, block, money, decToNumber, decFromNumber, intern, type Cell } from '../../core/index.ts';
import { drawSvg, type El, type Spread } from '../draw.ts';
import { tweenTo, tweenAt, type Tween } from '../draw-tween.ts';
import { mayMove, duration } from '../motion.ts';
import { rowField } from '../rows.ts';
import { chartSvg, chartFrame, SERIES_COLORS, pieColor, type ChartKind, type ChartSpec, type Series } from '../chart.ts';
import { byTime, pointText, type Timed } from '../chart-time.ts';
import { activeLanguage } from '../index.ts';
import { chartHover, retip, type ChartHover } from './chart-hover.ts';
import { get, str, own, display, flag, word } from './faces.ts';
import { type Mounted, host, el } from './mount.ts';
import { columns, cellText } from './tables.ts';
import { watchSize } from './sizes.ts';
import { followsPointer } from './canvas-events.ts';
import { setAsset } from './assets.ts';
import { setText } from './set-text.ts';

export const SVG_NS = 'http://www.w3.org/2000/svg';

/** Sets an attribute of a drawn node; a picture's address goes through the asset hook, as the image face's. */
function setAttr(n: Element, k: string, v: string): void {
  if (k === 'href' && n.localName === 'image') setAsset(n, 'href', v);
  else n.setAttribute(k, v);
}

export function svgNode(e: El): SVGElement {
  const n = document.createElementNS(SVG_NS, e.tag);
  for (const [k, v] of Object.entries(e.attrs)) setAttr(n, k, v);
  if (e.text !== undefined) n.textContent = e.text;
  for (const k of e.kids) n.append(svgNode(k));
  return n;
}

/**
 * A canvas: one SVG whose viewBox is the canvas's extent, as wide as it fits up to that. With `stretch` it is as
 * wide as it can be and as tall as its extent, and it is drawn again at each width: its points spread across it,
 * while its lines, dots and text keep their size.
 */
export function buildCanvas(m: Mounted): HTMLElement {
  const node = el('div', 'tb-canvas');
  const svg = document.createElementNS(SVG_NS, 'svg');
  node.append(svg);
  m.kids = svg;
  let width = 0;
  watchSize(node, () => {
    if (flag(m.face, 'stretch') && node.clientWidth !== width) {
      width = node.clientWidth;
      syncCanvas(m, true);
    }
  });
  return node;
}

/** What the gradients of each canvas are named after: one name per canvas, so two on a page never share an id. */
const canvasIds = new WeakMap<Mounted, string>();
let canvases = 0;
const idsOf = (m: Mounted): string => {
  let ids = canvasIds.get(m);
  if (ids === undefined) canvasIds.set(m, (ids = `tb-draw${++canvases}`));
  return ids;
};

/** What a canvas shows: the draw block and its picture, and the move under way, if any. */
const shows = new WeakMap<Mounted, { block: Cell; els: El[]; frame: number; to: Cell | null }>();

/**
 * Draws a canvas again. A new drawing of the same shape as the one on show moves there over the theme's time,
 * from wherever the last move had got to; one of another shape, a new width (resized), or a page that may not
 * move draws the new one at once.
 */
export function syncCanvas(m: Mounted, resized = false): void {
  const svg = m.kids as SVGSVGElement;
  const ext = get(m.face, 'extent');
  const [w, h] = ext.t === K.Pair ? [ext.x, ext.y] : [300, 150];
  const stretch = flag(m.face, 'stretch');
  m.el.classList.toggle('tb-stretch', stretch);
  // stretched, it takes the width the page gives it; before it has one, it is drawn at its own
  const wide = stretch ? m.el.clientWidth || w : w;
  svg.setAttribute('viewBox', `0 0 ${wide} ${h}`);
  svg.setAttribute('width', String(wide));
  svg.setAttribute('height', String(h));
  // its height is its extent's whatever its width: the page never scales it to keep the shape
  svg.style.height = stretch ? `${h}px` : '';
  // with a text, the drawing is a picture with that name; without, it is decoration. A canvas that takes the
  // focus carries the name itself, and the drawing inside is not read a second time.
  const t = str(m.face, 'text');
  const focusable = m.el.hasAttribute('tabindex');
  if (focusable && t !== null) m.el.setAttribute('aria-label', t);
  else m.el.removeAttribute('aria-label');
  if (t !== null && !focusable) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t);
    svg.removeAttribute('aria-hidden');
  } else {
    svg.removeAttribute('role');
    svg.removeAttribute('aria-label');
    svg.setAttribute('aria-hidden', 'true');
  }
  // a copy: the app may change its block in place, and the next drawing is told from this one
  const given = get(m.face, 'draw');
  const draw = given.t === K.Block ? block(copyDeep(given.s, given.i).data) : given;
  const spread: Spread = { x: w === 0 ? 1 : wide / w, y: 1, view: [wide, h] };
  const was = shows.get(m);
  // drawn again with the drawing it is moving to: the move goes on
  if (was !== undefined && was.frame !== 0 && !resized && was.to !== null && strictEqual(was.to, draw)) return;
  if (was !== undefined) cancelAnimationFrame(was.frame);
  const tween = was !== undefined && !resized && mayMove(m.el) && !followsPointer(m) ? tweenTo(was.block, was.els, draw, spread, idsOf(m)) : null;
  if (tween !== null && !sameDrawing(tween)) {
    move(m, svg, tween);
    return;
  }
  const { kids, error } = drawSvg(draw, spread, idsOf(m));
  if (error !== null) console.warn(`Trebol: ${error}`);
  shows.set(m, { block: draw, els: kids, frame: 0, to: null });
  svg.replaceChildren(...kids.map(svgNode));
}

/** Whether a move would go nowhere: the picture it goes to is the one on show. */
function sameDrawing(t: Tween): boolean {
  return JSON.stringify(t.fromEls) === JSON.stringify(t.toEls);
}

/** Runs a canvas's move, a frame at a time, easing out; each frame changes the nodes on show in place. */
function move(m: Mounted, svg: SVGSVGElement, t: Tween): void {
  const ms = duration();
  const start = performance.now();
  const at = { block: t.from as Cell, els: t.fromEls, frame: 0, to: t.to as Cell | null };
  shows.set(m, at);
  const step = (now: number): void => {
    const p = Math.min(1, (now - start) / ms);
    const f = tweenAt(t, 1 - (1 - p) ** 3);
    if (!repaint(svg, at.els, f.els)) svg.replaceChildren(...f.els.map(svgNode));
    at.block = f.block;
    at.els = f.els;
    at.frame = p === 1 ? 0 : requestAnimationFrame(step);
  };
  at.frame = requestAnimationFrame(step);
}

/**
 * Changes the nodes drawn from one picture so they show another of the same shape: only the attributes and
 * texts that differ, and the attributes it no longer has taken away. False when the nodes are not those of the first picture, so they must be made again.
 */
function repaint(parent: Element, was: El[], now: El[]): boolean {
  const nodes = parent.children;
  if (nodes.length !== now.length || was.length !== now.length) return false;
  for (let k = 0; k < now.length; k++) {
    const n = nodes[k]!;
    const a = was[k]!;
    const b = now[k]!;
    if (n.localName !== b.tag) return false;
    for (const [key, v] of Object.entries(b.attrs)) if (a.attrs[key] !== v) setAttr(n, key, v);
    // what the new picture leaves out goes, as a gradient's spreadMethod or focal point
    for (const key of Object.keys(a.attrs)) if (!Object.hasOwn(b.attrs, key)) n.removeAttribute(key);
    if (b.text !== undefined && a.text !== b.text) n.textContent = b.text;
    if (b.kids.length > 0 || a.kids.length > 0) {
      if (!repaint(n, a.kids, b.kids)) return false;
    }
  }
  return true;
}

export interface ChartParts {
  caption: HTMLElement; plot: HTMLElement; svg: SVGSVGElement; legend: HTMLElement; table: HTMLTableElement; empty: HTMLElement; width: number;
  /** What the pointer reads on a line with no dots; none on any other chart. */
  hover: ChartHover | null;
  tip: HTMLElement; rule: HTMLElement;
  /** Where the pointer is across the page while it is on the plot. */
  pointer: number | null;
}

export const CHART_HEIGHT: Record<string, number> = { small: 160, medium: 240, large: 360 };

/**
 * A chart: its text as a caption, the plot, a legend, and the same numbers as a
 * table that only a screen reader reads. It is drawn at the width it gets, and
 * again when that changes, so its text stays the size of the page's.
 */
export function buildChart(m: Mounted): HTMLElement {
  const node = el('figure', 'tb-chart');
  const caption = el('figcaption', 'tb-chart-caption');
  const plot = el('div', 'tb-chart-plot');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  plot.append(svg);
  const legend = el('ul', 'tb-chart-legend');
  // a table takes no height but its rows', so it is hidden inside a box that does
  const hidden = el('div', 'tb-sr-only');
  const table = el('table') as HTMLTableElement;
  hidden.append(table);
  const empty = el('p', 'tb-chart-empty');
  const tip = el('div', 'tb-chart-tip');
  const rule = el('div', 'tb-chart-rule');
  tip.hidden = rule.hidden = true;
  plot.append(rule, tip);
  node.append(caption, plot, legend, empty, hidden);
  const parts: ChartParts = { caption, plot, svg, legend, table, empty, width: 0, hover: null, tip, rule, pointer: null };
  m.kids = parts;
  chartHover(parts);
  watchSize(plot, () => {
    if (plot.clientWidth !== parts.width) drawChart(m);
  });
  return node;
}

/** A cell of a chart as a number, or null. */
export function chartNumber(v: Cell): number | null {
  if (v.t === K.Integer) return Number(v.v);
  if (v.t === K.Decimal || v.t === K.Percent) return v.v;
  if (v.t === K.Money) return decToNumber(v.v);
  return null;
}

/** How a number of the chart shows: as the values it stands for, money as money and percent as percent. */
export function chartFormat(sample: Cell | null): (n: number) => string {
  return n => {
    if (sample !== null && sample.t === K.Money) {
      const d = decFromNumber(Math.round(n * 100) / 100);
      if (d !== null) return display(money(d, sample.cur));
    }
    if (sample !== null && sample.t === K.Percent) return display({ t: K.Percent, v: n });
    return display(Number.isInteger(n) ? { t: K.Integer, v: n } : { t: K.Decimal, v: n });
  };
}

export function syncChart(m: Mounted): void {
  const p = m.kids as ChartParts;
  const t = str(m.face, 'text');
  setText(p.caption, t ?? '');
  p.caption.hidden = t === null;
  drawChart(m);
  srTable(m);
}

/** The rows of a chart in the order it draws them: by their moments on a time axis, else as they come. */
function chartRows(m: Mounted): { rows: Cell[]; timed: Timed | null } {
  const f = m.face;
  const data = get(f, 'data');
  const rows = data.t === K.Block ? data.s.data.slice(data.i) : [];
  const first = columns(f)[0]?.sym ?? intern('label');
  const kind = word(f, 'kind') ?? 'bar';
  const timed = kind === 'pie' ? null : byTime(rows, first);
  return { rows: timed?.rows ?? rows, timed };
}

export function drawChart(m: Mounted): void {
  const f = m.face;
  const p = m.kids as ChartParts;
  const cols = columns(f);
  const { rows, timed } = chartRows(m);
  const kind = (word(f, 'kind') ?? 'bar') as ChartKind;
  const lang = activeLanguage(host.rt);
  const span = timed === null ? 0 : timed.times[timed.times.length - 1]! - timed.times[0]!;
  const labels = timed !== null
    ? timed.times.map(ms => pointText(ms, span, timed.allDay, lang))
    : rows.map(r => cellText(rowField(r, cols[0]?.sym ?? intern('label'))));
  // the first number of each side says how that side's numbers show: money, percent or plain
  const sample: Array<Cell | null> = [null, null];
  const series: Series[] = cols.slice(1).map((c, k) => ({
    name: c.label,
    color: SERIES_COLORS[k % SERIES_COLORS.length]!,
    right: c.right,
    values: rows.map(r => {
      const v = rowField(r, c.sym);
      const n = chartNumber(v);
      const at = c.right ? 1 : 0;
      if (n !== null && sample[at] === null) sample[at] = v;
      return n;
    }),
  }));
  const format = chartFormat(sample[0] ?? sample[1] ?? null);
  const rightFormat = chartFormat(sample[1] ?? sample[0] ?? null);
  const nothing = rows.length === 0 || series.length === 0;
  p.empty.hidden = !nothing;
  p.plot.hidden = nothing;
  if (nothing) {
    p.empty.textContent = own('empty');
    p.legend.replaceChildren();
    p.hover = null;
    return;
  }
  const width = p.plot.clientWidth || 600;
  const height = CHART_HEIGHT[word(f, 'size') ?? 'medium'] ?? 240;
  p.width = p.plot.clientWidth;
  // no width of its own: it takes the plot's, so it never widens what holds it
  p.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const spec: ChartSpec = { kind, labels, series, stacked: flag(f, 'stacked'), width, height, format, rightFormat, lang, times: timed?.times };
  p.svg.replaceChildren(...chartSvg(spec).map(svgNode));
  // a line with no dots: the pointer reads its values
  const frame = kind === 'pie' ? null : chartFrame(spec);
  p.hover = frame !== null && frame.dense ? { frame, spec, width } : null;
  retip(p);
  // the legend names the series, or a pie's slices
  const keys = kind === 'pie' ? labels.map((l, i) => [l, pieColor(i)] as const) : series.length > 1 ? series.map(s => [s.name, s.color] as const) : [];
  p.legend.replaceChildren(...keys.map(([name, color]) => {
    const li = el('li', 'tb-chart-key');
    const swatch = el('span', 'tb-chart-swatch');
    swatch.style.setProperty('--tb-swatch', color);
    li.append(swatch, name);
    return li;
  }));
  p.legend.hidden = keys.length === 0;
}

/** The same numbers as the chart, as a table for a screen reader: made when the rows change, not the width. */
function srTable(m: Mounted): void {
  const f = m.face;
  const p = m.kids as ChartParts;
  const cols = columns(f);
  const { rows } = chartRows(m);
  if (rows.length === 0 || cols.length < 2) {
    p.table.replaceChildren();
    return;
  }
  const cap = el('caption');
  cap.textContent = str(f, 'text') ?? '';
  const head = el('tr');
  for (const c of cols) {
    const th = el('th');
    th.textContent = c.label;
    head.append(th);
  }
  const body = rows.map(r => {
    const tr = el('tr');
    for (const c of cols) {
      const td = el('td');
      td.textContent = cellText(rowField(r, c.sym));
      tr.append(td);
    }
    return tr;
  });
  p.table.replaceChildren(cap, el('thead'), el('tbody'));
  p.table.tHead!.append(head);
  p.table.tBodies[0]!.append(...body);
}
