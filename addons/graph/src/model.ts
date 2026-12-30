// The graph's data: the rows the program gives (nodes and edges), checked and keyed by id, and the rules that
// say each one's color, size and caption. Pure: no DOM, so Node tests reach it.

export type Row = Record<string, unknown>;

export interface Rule {
  color?: string;
  'color-by'?: string;
  size?: number;
  'size-by'?: [string, number, number];
  caption?: string | false;
}

export interface Rules {
  caption?: string | false;
  'color-by'?: string;
  /** [label, rule, label, rule ...] as the graph.trb rules give them, in the order written. */
  labels?: unknown[];
  types?: unknown[];
}

/** A node as drawn: its row, its place, and how it looks. */
export interface GNode {
  key: string;
  row: Row;
  labels: string[];
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Placed: it has a position (laid out or given). */
  placed: boolean;
  pinned: boolean;
  /** Given by positions: the layout leaves it until new nodes come. */
  held: boolean;
  /** Pinned or held: the layout does not move it. */
  fixed: boolean;
  r: number;
  /** A color word, or a palette pick as 'c:<word>', or '' for the quiet color. */
  color: string;
  caption: string;
  degree: number;
}

export interface GEdge {
  key: string;
  row: Row;
  type: string;
  s: number;
  t: number;
  color: string;
  caption: string;
  /** Its place among the edges between the same two nodes: 0 is straight, then ±1, ±2 ... */
  bend: number;
  /** Among the loops of one node, 0, 1, 2 ... */
  loop: number;
}

/**
 * The key of an id: its value and kind, so 1 and "1" are two. An integer past 2^53 comes from Trebol as a BigInt,
 * so it keeps every digit: a number key and a BigInt key of the same value never meet.
 */
export const keyOf = (id: unknown): string | null =>
  typeof id === 'number' && Number.isFinite(id) ? `n${id}` : typeof id === 'bigint' ? `n${id}` : typeof id === 'string' ? `s${id}` : null;

/** A value as JSON writes it, a BigInt as its digits. */
export const json = (v: unknown): string | undefined =>
  JSON.stringify(v, (_k, x: unknown) => typeof x === 'bigint' ? `\u0000${x}` : x)?.replace(/"\\u0000(-?\d+)"/g, '$1');

const shown = (id: unknown): string => json(id) ?? String(id);

const textOf = (v: unknown): string => typeof v === 'string' ? v : v === null || v === undefined ? '' : typeof v === 'object' ? json(v) ?? '' : String(v);

/** A row's field, its key matched without case, as Trebol's words are. */
export function field(row: Row, name: string): unknown {
  if (Object.hasOwn(row, name)) return row[name];
  const low = name.toLowerCase();
  for (const k of Object.keys(row)) if (k.toLowerCase() === low) return row[k];
  return undefined;
}

/** The rows of the nodes as nodes; those that cannot be drawn are told to `warn` and left out. */
export function readNodes(raw: unknown, old: Map<string, GNode>, warn: (s: string) => void): GNode[] {
  const out: GNode[] = [];
  const seen = new Set<string>();
  for (const row of Array.isArray(raw) ? raw : []) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      warn(`trebol-graph: a node is a map, so ${shown(row)} is left out`);
      continue;
    }
    const r = row as Row;
    const key = keyOf(r['id']);
    if (key === null) {
      warn(`trebol-graph: a node with no id (a number or a text) is left out: ${shown(r)}`);
      continue;
    }
    if (seen.has(key)) {
      warn(`trebol-graph: the node ${shown(r)} is left out: another node had the id ${shown(r['id'])} first`);
      continue;
    }
    seen.add(key);
    const labels = (Array.isArray(r['labels']) ? r['labels'] : []).filter(l => typeof l === 'string') as string[];
    const was = old.get(key);
    out.push({
      key, row: r, labels,
      x: was?.x ?? 0, y: was?.y ?? 0, vx: 0, vy: 0, placed: was?.placed ?? false, pinned: was?.pinned ?? false,
      held: was?.held ?? false, fixed: false, r: 12, color: '', caption: '', degree: 0,
    });
  }
  return out;
}

/**
 * The rows of the edges between `nodes`; those that cannot be drawn are told and left out. An edge to a node that
 * was once in the graph and has been taken away goes with it, with nothing said: taking a node away is normal.
 */
export function readEdges(raw: unknown, nodes: GNode[], known: Set<string>, warn: (s: string) => void): GEdge[] {
  const at = new Map<string, number>();
  nodes.forEach((n, i) => at.set(n.key, i));
  const out: GEdge[] = [];
  const seen = new Set<string>();
  for (const row of Array.isArray(raw) ? raw : []) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      warn(`trebol-graph: an edge is a map, so ${shown(row)} is left out`);
      continue;
    }
    const r = row as Row;
    const key = keyOf(r['id']);
    if (key === null) {
      warn(`trebol-graph: an edge with no id (a number or a text) is left out: ${shown(r)}`);
      continue;
    }
    if (seen.has(key)) {
      warn(`trebol-graph: the edge ${shown(r)} is left out: another edge had the id ${shown(r['id'])} first`);
      continue;
    }
    const fk = keyOf(r['from']), tk = keyOf(r['to']);
    const s = fk === null ? undefined : at.get(fk), t = tk === null ? undefined : at.get(tk);
    if (s === undefined || t === undefined) {
      const missing = [s === undefined ? fk : null, t === undefined ? tk : null].filter(k => k !== null) as string[];
      if (fk === null || tk === null || missing.some(k => !known.has(k))) {
        const which = s === undefined ? r['from'] : r['to'];
        warn(`trebol-graph: the edge ${shown(r['id'])} is left out: it goes from ${shown(r['from'])} to ${shown(r['to'])}, and ${shown(which)} is no node's id`);
      }
      continue;
    }
    seen.add(key);
    out.push({ key, row: r, type: textOf(r['type']), s, t, color: '', caption: '', bend: 0, loop: 0 });
  }
  // the edges between the same two nodes, either way, bend apart; a node's loops grow one around the other
  const groups = new Map<string, GEdge[]>();
  for (const e of out) {
    const k = e.s === e.t ? `l${e.s}` : e.s < e.t ? `${e.s}-${e.t}` : `${e.t}-${e.s}`;
    let g = groups.get(k);
    if (g === undefined) groups.set(k, g = []);
    g.push(e);
  }
  for (const g of groups.values()) {
    g.forEach((e, i) => {
      if (e.s === e.t) e.loop = i;
      // 0, then 1, -1, 2, -2 ... with an even count none straight: ±0.5, ±1.5 ...
      else e.bend = g.length % 2 === 1 ? (i === 0 ? 0 : (i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2)) : (i % 2 === 0 ? 1 : -1) * (Math.floor(i / 2) + 0.5);
    });
  }
  for (const n of nodes) n.degree = 0;
  for (const e of out) {
    nodes[e.s]!.degree++;
    if (e.t !== e.s) nodes[e.t]!.degree++;
  }
  return out;
}

// ---------- the look ----------

/** The saturated color words a label or a value of color-by gets with no color of its own. */
export const PALETTE = ['red', 'blue', 'green', 'orange', 'purple', 'teal', 'magenta', 'gold', 'cyan', 'brown'];

/** FNV-1a: the same text the same number, in every app and session. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export const pick = (s: string): string => PALETTE[hash(s) % PALETTE.length]!;

/** The rules of a kind (labels or types) as [lowercase name, rule] in the order written. */
function pairs(list: unknown): Array<[string, Rule]> {
  const out: Array<[string, Rule]> = [];
  const a = Array.isArray(list) ? list : [];
  for (let i = 0; i + 1 < a.length; i += 2) {
    if (typeof a[i] === 'string' && a[i + 1] !== null && typeof a[i + 1] === 'object') out.push([(a[i] as string).toLowerCase(), a[i + 1] as Rule]);
  }
  return out;
}

const number = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;

function captionOf(row: Row, rule: string | false | undefined, fallback: () => string): string {
  if (rule === false) return '';
  if (typeof rule === 'string') return textOf(field(row, rule));
  return fallback();
}

/** Gives each node and edge its color, radius and caption by the rules. */
export function applyRules(rules: Rules | null, nodes: GNode[], edges: GEdge[]): void {
  const labelRules = pairs(rules?.labels);
  const typeRules = pairs(rules?.types);
  const ruleOf = (n: GNode): Rule | null => {
    for (const [name, rule] of labelRules) if (n.labels.some(l => l.toLowerCase() === name)) return rule;
    return null;
  };
  const chosen = nodes.map(ruleOf);
  // the ends of each size-by, over the nodes its rule gives a look to
  const ends = new Map<Rule, [number, number]>();
  nodes.forEach((n, i) => {
    const rule = chosen[i];
    const sb = rule?.['size-by'];
    if (!rule || !Array.isArray(sb)) return;
    const v = number(field(n.row, sb[0]));
    if (v === null) return;
    const e = ends.get(rule);
    ends.set(rule, e ? [Math.min(e[0], v), Math.max(e[1], v)] : [v, v]);
  });
  nodes.forEach((n, i) => {
    const rule = chosen[i];
    const by = rule?.['color-by'] ?? rules?.['color-by'];
    const byValue = by === undefined ? undefined : field(n.row, by);
    if (byValue !== undefined && byValue !== null) n.color = `c:${pick(json(byValue) ?? '')}`;
    else if (rule?.color) n.color = rule.color;
    else n.color = n.labels.length > 0 ? `c:${pick(n.labels[0]!.toLowerCase())}` : '';
    n.r = number(rule?.size) ?? 12;
    const sb = rule?.['size-by'];
    if (rule && Array.isArray(sb)) {
      const v = number(field(n.row, sb[0]));
      const e = ends.get(rule);
      if (v !== null && e && e[1] > e[0]) n.r = sb[1] + (sb[2] - sb[1]) * (v - e[0]) / (e[1] - e[0]);
    }
    n.caption = captionOf(n.row, rule?.caption ?? rules?.caption, () => {
      for (const f of ['name', 'title', 'id']) {
        const v = field(n.row, f);
        if (v !== undefined && v !== null) return textOf(v);
      }
      return '';
    });
  });
  for (const e of edges) {
    const low = e.type.toLowerCase();
    const rule = typeRules.find(([name]) => name === low)?.[1] ?? null;
    e.color = rule?.color ?? '';
    e.caption = captionOf(e.row, rule?.caption, () => e.type);
  }
}

/** The ids a highlight or hide map gives, by kind, as keys. */
export function marks(v: unknown): { nodes: Set<string>; edges: Set<string> } {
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
