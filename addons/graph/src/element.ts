// <trebol-graph>: the element of the graph face. Trebol sets its facets (nodes, edges, positions, highlight, hide)
// and its props (rules, empty) as properties, listens to its select, expand and menu events, reads the facets back
// when it sends change (each time the nodes come to rest and after a drag), and calls its actions.

import { readNodes, readEdges, applyRules, keyOf, hash, type GNode, type GEdge, type Rules } from './model.ts';
import { makeSim, tick, running, seed, type Sim } from './layout.ts';
import { fitView, toScreen, type View, type Pt } from './geometry.ts';
import { draw, type Scene } from './draw.ts';
import { listen } from './input.ts';
import { newPace, touch, restartPace, frameBudget, frameEnd } from './pace.ts';

const CSS = `
:host { display: block; position: relative; width: 100%; min-width: 320px; height: 360px; min-height: 160px; box-sizing: border-box;
  border: 1px solid var(--tb-border, #ccc); border-radius: 4px; outline: none; touch-action: none;
  user-select: none; -webkit-user-select: none; overflow: hidden; }
:host(:focus-visible) { outline: 2px solid var(--tb-focus, Highlight); outline-offset: 2px; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.tip { position: absolute; pointer-events: none; max-width: 240px; padding: 4px 8px; border-radius: 4px;
  font: 12px/1.35 inherit; color: var(--tb-text, #222); background: var(--tb-raised, #fff);
  border: 1px solid var(--tb-border, #ccc); box-shadow: 0 2px 6px rgb(0 0 0 / 0.12); white-space: pre-line; }
.tip[hidden] { display: none; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;

/** The ids a highlight or hide map gives, by kind, as keys. */
function marks(v: unknown): { nodes: Set<string>; edges: Set<string> } {
  const out = { nodes: new Set<string>(), edges: new Set<string>() };
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const kind of ['nodes', 'edges'] as const) {
    const ids = (v as Record<string, unknown>)[kind];
    for (const id of Array.isArray(ids) ? ids : []) {
      const k = keyOf(id);
      if (k !== null) out[kind].add(k);
    }
  }
  return out;
}

export type Chosen = { kind: 'node' | 'edge'; key: string };

export function defineGraph(): void {
  if (customElements.get('trebol-graph') !== undefined) return;

  class TrebolGraph extends HTMLElement {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    tip: HTMLDivElement;
    live: HTMLDivElement;
    rawNodes: unknown = [];
    rawEdges: unknown = [];
    rawPositions: unknown = null;
    rawHighlight: unknown = null;
    rawHide: unknown = null;
    rulesValue: Rules | null = null;
    emptyText = '';
    graphNodes: GNode[] = [];
    graphEdges: GEdge[] = [];
    nodeAt = new Map<string, number>();
    edgeAt = new Map<string, number>();
    known = new Set<string>();
    lit = marks(null);
    hiddenMarks = marks(null);
    chosen: Chosen[] = [];
    focusKey: string | null = null;
    view: View = { k: 1, tx: 0, ty: 0 };
    autoFit = true;
    sim: Sim | null = null;
    /** Where the running layout started: its alpha and the places the nodes had before new ones were seeded. */
    origin: { alpha: number; at: Map<string, [number, number]> } | null = null;
    frame = 0;
    /** How much of each frame the layout may take (pace.ts). */
    pace = newPace();
    pending = { data: false, positions: false, flush: false };
    box: [Pt, Pt] | null = null;
    w = 0;
    h = 0;
    sized: ResizeObserver;
    motion: MediaQueryList;

    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = CSS;
      this.canvas = document.createElement('canvas');
      this.canvas.setAttribute('aria-hidden', 'true');
      this.ctx = this.canvas.getContext('2d')!;
      this.tip = document.createElement('div');
      this.tip.className = 'tip';
      this.tip.hidden = true;
      this.live = document.createElement('div');
      this.live.className = 'sr';
      this.live.setAttribute('aria-live', 'polite');
      root.append(style, this.canvas, this.tip, this.live);
      this.sized = new ResizeObserver(() => this.resize());
      this.motion = matchMedia('(prefers-reduced-motion: reduce)');
      listen(this);
      const touched = (): void => touch(this.pace, performance.now());
      for (const name of ['pointerdown', 'pointermove', 'wheel', 'keydown']) this.addEventListener(name, touched, { passive: true });
    }

    connectedCallback(): void {
      if (!this.hasAttribute('tabindex')) this.tabIndex = 0;
      if (!this.hasAttribute('role')) this.setAttribute('role', 'application');
      // the page's widget rule lets a widget shrink to nothing in a row; a graph needs room to draw
      if (this.style.minWidth === '') this.style.minWidth = '320px';
      this.setAttribute('aria-roledescription', 'graph');
      this.sized.observe(this);
      this.resize();
      // back on the page at the same size: a layout cut short when it was taken off goes on
      this.paint();
    }

    disconnectedCallback(): void {
      this.sized.disconnect();
      if (this.frame !== 0) cancelAnimationFrame(this.frame);
      this.frame = 0;
      restartPace(this.pace);
    }

    // ---------- what Trebol sets and reads ----------

    get value(): null { return null; }
    set value(_v: unknown) { /* a graph's value is its facets */ }

    get nodes(): unknown { return this.rawNodes; }
    set nodes(v: unknown) { this.rawNodes = v; this.later('data'); }
    get edges(): unknown { return this.rawEdges; }
    set edges(v: unknown) { this.rawEdges = v; this.later('data'); }
    get highlight(): unknown { return this.rawHighlight; }
    set highlight(v: unknown) { this.rawHighlight = v; this.lit = marks(v); this.paint(); }
    get hide(): unknown { return this.rawHide; }
    set hide(v: unknown) {
      this.rawHide = v;
      this.hiddenMarks = marks(v);
      // the keyboard's place leaves a node hidden: shown again, it is not focused unless an arrow takes it
      if (this.focusKey !== null && this.hiddenMarks.nodes.has(this.focusKey)) this.focusKey = null;
      this.paint();
    }
    get rules(): unknown { return this.rulesValue; }
    set rules(v: unknown) {
      this.rulesValue = v !== null && typeof v === 'object' ? v as Rules : null;
      applyRules(this.rulesValue, this.graphNodes, this.graphEdges);
      this.paint();
    }
    get empty(): string { return this.emptyText; }
    set empty(v: unknown) { this.emptyText = typeof v === 'string' ? v : ''; this.paint(); }

    /** Where every node is: [id x y pinned] each, in the order of the nodes. */
    get positions(): unknown {
      return this.graphNodes.filter(n => n.placed).map(n => [n.row['id'], n.x, n.y, n.pinned]);
    }
    set positions(v: unknown) { this.rawPositions = v; this.later('positions'); }

    /** Data set in one turn is read once, after it: nodes and edges together, then the positions. */
    later(what: 'data' | 'positions'): void {
      this.pending[what] = true;
      if (this.pending.flush) return;
      this.pending.flush = true;
      queueMicrotask(() => this.flush());
    }

    flush(): void {
      this.pending.flush = false;
      let fresh = false, again = false, resume = false, restart = false;
      let old = new Map<string, GNode>();
      if (this.pending.data) {
        this.pending.data = false;
        old = new Map<string, GNode>(this.graphNodes.map(n => [n.key, n]));
        const placedBefore = this.graphNodes.some(n => n.placed);
        const shape = this.shape();
        const warn = (s: string): void => console.warn(s);
        this.graphNodes = readNodes(this.rawNodes, old, warn);
        this.graphEdges = readEdges(this.rawEdges, this.graphNodes, this.known, warn);
        for (const n of this.graphNodes) this.known.add(n.key);
        this.nodeAt = new Map(this.graphNodes.map((n, i) => [n.key, i]));
        this.edgeAt = new Map(this.graphEdges.map((e, i) => [e.key, i]));
        applyRules(this.rulesValue, this.graphNodes, this.graphEdges);
        this.chosen = this.chosen.filter(c => (c.kind === 'node' ? this.nodeAt : this.edgeAt).has(c.key));
        if (this.focusKey !== null && !this.nodeAt.has(this.focusKey)) this.focusKey = null;
        if (this.sim !== null && this.shape() !== shape) {
          // other nodes or edges while the layout runs: it starts again from where it started, so the places do
          // not hang on when the rows came
          restart = true;
        } else if (this.graphNodes.some(n => !n.placed)) {
          // new nodes: the others may move again to make room, unless pinned
          for (const n of this.graphNodes) n.held = false;
          fresh = !placedBefore;
          again = true;
        } else if (this.sim !== null) {
          // the layout was running over the nodes read before: it goes on over these, from where it was
          resume = true;
        }
        if (this.graphNodes.length === 0) {
          this.sim = null;
          this.autoFit = true;
          resume = false;
          restart = false;
        }
      }
      if (this.pending.positions) {
        this.pending.positions = false;
        for (const p of Array.isArray(this.rawPositions) ? this.rawPositions : []) {
          if (!Array.isArray(p)) continue;
          const k = keyOf(p[0]);
          const i = k === null ? undefined : this.nodeAt.get(k);
          if (i === undefined || typeof p[1] !== 'number' || typeof p[2] !== 'number' || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) continue;
          const n = this.graphNodes[i]!;
          n.x = p[1]; n.y = p[2]; n.vx = 0; n.vy = 0;
          n.pinned = p[3] === true;
          n.held = true;
          n.placed = true;
          // given while the layout runs: it starts again, so the nodes it placed go around this one
          if (this.sim !== null && !again) { restart = true; resume = false; }
        }
        if (this.sim === null && !again) this.changed();
      }
      // new nodes are placed after the given places are taken, so they go around them; given places stay
      if (restart) this.restart();
      else if (again) {
        this.origin = this.from(fresh ? 1 : 0.5);
        seed(this.graphNodes, this.links(), hash);
        this.start(fresh ? 1 : 0.5);
      } else if (resume) this.resume(old);
      this.paint();
    }

    links(): Array<[number, number]> {
      return this.graphEdges.map(e => [e.s, e.t] as [number, number]);
    }

    /** Starts the layout over the nodes as they are now. */
    start(alpha: number): void {
      for (const n of this.graphNodes) n.fixed = n.pinned || n.held;
      this.sim = makeSim(this.graphNodes, this.links(), alpha);
      restartPace(this.pace);
      if (this.motion.matches) this.settleQuietly(this.sim);
      else this.paint();
    }

    /** The nodes and edges as the layout sees them: which nodes, in what order, and what joins them. */
    shape(): string {
      return this.graphNodes.map(n => n.key).join('\u0000') + '\u0001' + this.graphEdges.map(e => `${e.s} ${e.t}`).join(',');
    }

    /** A layout about to start at `alpha` from the places the nodes have now. */
    from(alpha: number): { alpha: number; at: Map<string, [number, number]> } {
      return { alpha, at: new Map(this.graphNodes.filter(n => n.placed).map(n => [n.key, [n.x, n.y]])) };
    }

    /**
     * Starts the running layout again over the nodes and edges read now, from the places it started from: nodes
     * it seeded are seeded again, with the edges there are now. Nodes held where they were given or dragged stay.
     */
    restart(): void {
      const o = this.origin!;
      for (const n of this.graphNodes) {
        if (n.pinned || n.held) continue;
        const p = o.at.get(n.key);
        if (p !== undefined) { n.x = p[0]; n.y = p[1]; n.placed = true; } else n.placed = false;
        n.vx = 0; n.vy = 0;
      }
      seed(this.graphNodes, this.links(), hash);
      this.start(o.alpha);
    }

    /**
     * Goes on with the running layout over the nodes as they are now (read again: new rows, some taken away, new
     * edges), with the speed each node had, so rows set again with the same nodes and edges settle where they would
     * have.
     */
    resume(old: Map<string, GNode>): void {
      const was = this.sim!;
      for (const n of this.graphNodes) {
        const o = old.get(n.key);
        if (o !== undefined) { n.vx = o.vx; n.vy = o.vy; }
        n.fixed = n.pinned || n.held;
      }
      this.sim = makeSim(this.graphNodes, this.links(), was.alpha);
      this.sim.ticks = was.ticks;
      if (this.motion.matches) this.settleQuietly(this.sim);
      else this.paint();
    }

    /** With motion off: the layout runs in slices with no drawing, and the nodes show where they settle. */
    settleQuietly(sim: Sim): void {
      const slice = (): void => {
        if (this.sim !== sim) return;
        const t0 = performance.now();
        for (const n of this.graphNodes) n.fixed = n.pinned || n.held;
        while (running(sim) && performance.now() - t0 < 30) tick(sim);
        if (running(sim)) { setTimeout(slice, 0); return; }
        this.sim = null;
        if (this.autoFit) this.fitAll();
        this.paint();
        this.changed();
      };
      setTimeout(slice, 0);
    }

    /** Tells Trebol the facets changed: it reads them back. */
    changed(): void {
      this.dispatchEvent(new Event('change'));
    }

    // ---------- drawing ----------

    visible(): boolean { return this.isConnected && this.w > 0 && this.h > 0; }

    resize(): void {
      const w = this.clientWidth, h = this.clientHeight;
      if (w === this.w && h === this.h) return;
      const first = this.w === 0 || this.h === 0;
      this.w = w; this.h = h;
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.max(1, Math.round(w * dpr));
      this.canvas.height = Math.max(1, Math.round(h * dpr));
      if (first && this.autoFit && this.graphNodes.length > 0) this.fitAll();
      this.paint();
    }

    /** Asks for a frame, unless one is coming or the graph is not on the screen. */
    paint(): void {
      if (this.frame !== 0 || !this.visible()) return;
      this.frame = requestAnimationFrame(() => this.onFrame());
    }

    onFrame(): void {
      this.frame = 0;
      const sim = this.sim;
      if (sim !== null && !this.motion.matches) {
        const t0 = performance.now();
        for (const n of this.graphNodes) n.fixed = n.pinned || n.held;
        const most = frameBudget(this.pace, t0);
        let k = 0;
        while (running(sim) && k < most.ticks && (k === 0 || performance.now() - t0 < most.ms)) { tick(sim); k++; }
        if (this.autoFit) this.fitAll();
        if (!running(sim)) {
          this.sim = null;
          this.changed();
        }
      }
      if (this.sim === null || !this.motion.matches) this.render();
      if (this.sim !== null && !this.motion.matches) { frameEnd(this.pace, performance.now()); this.paint(); }
    }

    nodeShown = (i: number): boolean => !this.hiddenMarks.nodes.has(this.graphNodes[i]!.key);
    edgeShown = (i: number): boolean => {
      const e = this.graphEdges[i]!;
      return !this.hiddenMarks.edges.has(e.key) && this.nodeShown(e.s) && this.nodeShown(e.t);
    };

    scene(): Scene {
      const cs = getComputedStyle(this);
      const cache = new Map<string, string>();
      const prop = (name: string, or: string): string => {
        let v = cache.get(name);
        if (v === undefined) cache.set(name, v = cs.getPropertyValue(name).trim() || or);
        return v;
      };
      const ROLES = ['primary', 'accent', 'danger', 'success', 'warning', 'muted', 'text', 'border', 'border-strong', 'surface', 'raised', 'bg'];
      const anyLit = this.lit.nodes.size + this.lit.edges.size > 0;
      const chosenNodes = new Set<number>(), chosenEdges = new Set<number>();
      for (const c of this.chosen) {
        const i = (c.kind === 'node' ? this.nodeAt : this.edgeAt).get(c.key);
        if (i !== undefined) (c.kind === 'node' ? chosenNodes : chosenEdges).add(i);
      }
      return {
        view: this.view, w: this.w, h: this.h, nodes: this.graphNodes, edges: this.graphEdges,
        nodeShown: this.nodeShown, edgeShown: this.edgeShown,
        nodeDim: i => anyLit && !this.lit.nodes.has(this.graphNodes[i]!.key),
        edgeDim: i => anyLit && !this.lit.edges.has(this.graphEdges[i]!.key),
        chosenNodes, chosenEdges,
        focus: this.focusKey === null ? -1 : this.nodeAt.get(this.focusKey) ?? -1,
        showFocus: this.matches(':focus'),
        box: this.box, empty: this.emptyText,
        color: (word, quiet) => {
          const w = word.startsWith('c:') ? word.slice(2) : word;
          if (w === '') return quiet;
          return ROLES.includes(w) ? prop(`--tb-${w}`, quiet) : prop(`--tb-c-${w}`, quiet);
        },
        theme: {
          text: prop('--tb-text', '#222'), muted: prop('--tb-muted', '#777'), quiet: prop('--tb-muted', '#999'),
          edge: prop('--tb-border-strong', '#999'), focus: prop('--tb-focus', '#36c'),
          font: cs.fontFamily || 'sans-serif', bg: prop('--tb-bg', '#fff'),
        },
      };
    }

    render(): void {
      const dpr = this.canvas.width / Math.max(1, this.w);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(this.ctx, this.scene());
    }

    // ---------- the view ----------

    fitOn(idx: number[]): void {
      if (idx.length === 0) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const i of idx) {
        const n = this.graphNodes[i]!;
        x0 = Math.min(x0, n.x - n.r); x1 = Math.max(x1, n.x + n.r);
        y0 = Math.min(y0, n.y - n.r); y1 = Math.max(y1, n.y + n.r + 14);
      }
      const w = this.clientWidth || this.w, h = this.clientHeight || this.h;
      if (w === 0 || h === 0) return;
      this.view = fitView(x0, y0, x1, y1, w, h);
    }

    fitAll(): void {
      this.fitOn(this.graphNodes.map((_, i) => i).filter(this.nodeShown));
    }

    zoomAt(f: number, sx: number, sy: number): void {
      const v = this.view;
      const k = Math.max(0.02, Math.min(8, v.k * f));
      const r = k / v.k;
      this.view = { k, tx: sx - (sx - v.tx) * r, ty: sy - (sy - v.ty) * r };
      this.autoFit = false;
      this.paint();
    }

    // ---------- actions ----------

    fit(): void {
      this.resize();
      this.fitAll();
      this.paint();
    }

    'fit-selection'(): void {
      this.resize();
      const idx = new Set<number>();
      for (const c of this.chosen) {
        if (c.kind === 'node') {
          const i = this.nodeAt.get(c.key);
          if (i !== undefined) idx.add(i);
        } else {
          const e = this.graphEdges[this.edgeAt.get(c.key) ?? -1];
          if (e) { idx.add(e.s); idx.add(e.t); }
        }
      }
      if (idx.size === 0) this.fitAll(); else this.fitOn([...idx]);
      this.paint();
    }

    unpin(...ids: unknown[]): void {
      let any = false;
      for (const id of ids.flat()) {
        const k = keyOf(id);
        const i = k === null ? undefined : this.nodeAt.get(k);
        if (i === undefined) continue;
        const n = this.graphNodes[i]!;
        n.pinned = false; n.held = false;
        any = true;
      }
      if (any) {
        this.origin = this.from(0.3);
        this.start(0.3);
      }
    }

    picture(): string {
      const c = document.createElement('canvas');
      c.width = this.canvas.width; c.height = this.canvas.height;
      const ctx = c.getContext('2d')!;
      const sc = this.scene();
      ctx.fillStyle = sc.theme.bg;
      ctx.fillRect(0, 0, c.width, c.height);
      if (this.w > 0) {
        const dpr = c.width / this.w;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        draw(ctx, { ...sc, showFocus: false, box: null });
      }
      return c.toDataURL('image/png');
    }

    // ---------- choosing, told to Trebol ----------

    rowOf(c: Chosen): unknown {
      return c.kind === 'node' ? this.graphNodes[this.nodeAt.get(c.key)!]?.row : this.graphEdges[this.edgeAt.get(c.key)!]?.row;
    }

    /** The choice as Trebol's select gives it: the row (a block of rows for many) and its kind. */
    told(): { row: unknown; kind: string | null } {
      if (this.chosen.length === 0) return { row: null, kind: null };
      if (this.chosen.length === 1) return { row: this.rowOf(this.chosen[0]!), kind: this.chosen[0]!.kind };
      return { row: this.chosen.map(c => this.rowOf(c)), kind: 'many' };
    }

    choose(list: Chosen[]): void {
      this.chosen = list;
      this.dispatchEvent(new CustomEvent('select', { detail: this.told() }));
      this.paint();
      if (this.focusKey !== null) this.announce(this.focusKey);
    }

    expand(i: number): void {
      this.dispatchEvent(new CustomEvent('expand', { detail: { row: this.graphNodes[i]!.row } }));
    }

    menuAt(x: number, y: number): void {
      this.dispatchEvent(new CustomEvent('menu', { detail: { x, y, ...this.told() } }));
    }

    /** What a screen reader hears of a node: caption, labels, edges, whether chosen. */
    announce(key: string): void {
      const i = this.nodeAt.get(key);
      if (i === undefined) return;
      const n = this.graphNodes[i]!;
      const chosen = this.chosen.some(c => c.kind === 'node' && c.key === key);
      const parts = [n.caption || String(n.row['id']), n.labels.join(', '), `${n.degree} ${n.degree === 1 ? 'edge' : 'edges'}`];
      if (chosen) parts.push('chosen');
      this.live.textContent = parts.filter(p => p !== '').join(', ');
    }

    screenOf(i: number): Pt {
      const n = this.graphNodes[i]!;
      return toScreen(this.view, n.x, n.y);
    }
  }

  customElements.define('trebol-graph', TrebolGraph);
}

export type Graph = HTMLElement & {
  canvas: HTMLCanvasElement; tip: HTMLDivElement; graphNodes: GNode[]; graphEdges: GEdge[]; nodeAt: Map<string, number>;
  edgeAt: Map<string, number>; chosen: Chosen[]; focusKey: string | null; view: View; autoFit: boolean; box: [Pt, Pt] | null;
  sim: Sim | null;
  nodeShown: (i: number) => boolean; edgeShown: (i: number) => boolean; paint(): void; fitAll(): void;
  zoomAt(f: number, sx: number, sy: number): void; choose(list: Chosen[]): void; expand(i: number): void;
  menuAt(x: number, y: number): void; announce(key: string): void; changed(): void; screenOf(i: number): Pt;
};
