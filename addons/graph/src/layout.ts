// The layout: a force simulation (springs along edges, charge between nodes by Barnes-Hut, a pull to the middle)
// that runs a tick at a time and stops when the nodes are still. Pure and seeded: the same nodes and edges give
// the same places every time, however many ticks each frame runs. Fixed bodies push and pull but do not move.

export interface Body { x: number; y: number; vx: number; vy: number; fixed: boolean }

export interface Sim {
  bodies: Body[];
  links: Int32Array;
  strength: Float64Array;
  bias: Float64Array;
  alpha: number;
  ticks: number;
}

export const ALPHA_MIN = 0.001;
const DECAY = 1 - Math.pow(ALPHA_MIN, 1 / 300);
const DISTANCE = 80;
const CHARGE = -220;
const GRAVITY = 0.04;
const FRICTION = 0.6;
const THETA2 = 0.81;
const MAX_TICKS = 600;

/** A simulation of the bodies joined by the links (pairs of indices), starting at `alpha` (1 fresh, less to adjust). */
export function makeSim(bodies: Body[], links: Array<[number, number]>, alpha: number): Sim {
  const ls = links.filter(([s, t]) => s !== t);
  const count = new Int32Array(bodies.length);
  for (const [s, t] of ls) { count[s]!++; count[t]!++; }
  const flat = new Int32Array(ls.length * 2);
  const strength = new Float64Array(ls.length), bias = new Float64Array(ls.length);
  ls.forEach(([s, t], i) => {
    flat[2 * i] = s; flat[2 * i + 1] = t;
    strength[i] = 1 / Math.min(count[s]!, count[t]!);
    bias[i] = count[s]! / (count[s]! + count[t]!);
  });
  return { bodies, links: flat, strength, bias, alpha, ticks: 0 };
}

/** Whether it still has work: some body free and not yet still. */
export function running(sim: Sim): boolean {
  return sim.alpha >= ALPHA_MIN && sim.ticks < MAX_TICKS && sim.bodies.some(b => !b.fixed);
}

/** A tiny nudge for bodies on the same spot, the same each time. */
const jiggle = (i: number): number => ((i % 13) + 1) * 1e-4 * (i % 2 === 0 ? 1 : -1);

/** One tick. */
export function tick(sim: Sim): void {
  const { bodies, links, strength, bias } = sim;
  const alpha = sim.alpha;
  // springs
  for (let i = 0; i < strength.length; i++) {
    const s = bodies[links[2 * i]!]!, t = bodies[links[2 * i + 1]!]!;
    let dx = t.x + t.vx - s.x - s.vx, dy = t.y + t.vy - s.y - s.vy;
    if (dx === 0 && dy === 0) { dx = jiggle(i); dy = jiggle(i + 7); }
    let l = Math.sqrt(dx * dx + dy * dy);
    l = (l - DISTANCE) / l * alpha * strength[i]!;
    dx *= l; dy *= l;
    const b = bias[i]!;
    t.vx -= dx * b; t.vy -= dy * b;
    s.vx += dx * (1 - b); s.vy += dy * (1 - b);
  }
  // charge
  const tree = build(bodies);
  if (tree !== null) {
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i]!;
      if (!b.fixed) repel(tree, b, i, alpha);
    }
  }
  // the middle, then move
  for (const b of bodies) {
    if (b.fixed) { b.vx = 0; b.vy = 0; continue; }
    b.vx -= b.x * GRAVITY * alpha;
    b.vy -= b.y * GRAVITY * alpha;
    b.vx *= FRICTION; b.vy *= FRICTION;
    b.x += b.vx; b.y += b.vy;
  }
  sim.alpha += (0 - sim.alpha) * DECAY;
  sim.ticks++;
}

/** Runs it to the end (motion off, or tests). */
export function settle(sim: Sim): void {
  while (running(sim)) tick(sim);
}

// ---------- Barnes-Hut ----------

interface Quad {
  x0: number; y0: number; size: number;
  /** Total charge (body count) and its centre. */
  n: number; cx: number; cy: number;
  /** A leaf holds bodies (several only when they share a spot); an inner quad its four children. */
  body: number[] | null;
  kids: Array<Quad | null> | null;
}

function build(bodies: Body[]): Quad | null {
  if (bodies.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of bodies) {
    if (b.x < x0) x0 = b.x; if (b.x > x1) x1 = b.x;
    if (b.y < y0) y0 = b.y; if (b.y > y1) y1 = b.y;
  }
  const size = Math.max(x1 - x0, y1 - y0, 1) * 1.0001;
  const root: Quad = { x0, y0, size, n: 0, cx: 0, cy: 0, body: null, kids: null };
  for (let i = 0; i < bodies.length; i++) insert(root, bodies, i, 0);
  sum(root, bodies);
  return root;
}

function insert(q: Quad, bodies: Body[], i: number, depth: number): void {
  if (q.kids === null) {
    if (q.body === null) { q.body = [i]; return; }
    const o = bodies[q.body[0]!]!, b = bodies[i]!;
    if (depth > 40 || (o.x === b.x && o.y === b.y)) { q.body.push(i); return; }
    const old = q.body;
    q.body = null;
    q.kids = [null, null, null, null];
    for (const j of old) place(q, bodies, j, depth);
  }
  place(q, bodies, i, depth);
}

function place(q: Quad, bodies: Body[], i: number, depth: number): void {
  const b = bodies[i]!;
  const h = q.size / 2;
  const right = b.x >= q.x0 + h ? 1 : 0, down = b.y >= q.y0 + h ? 1 : 0;
  const k = right + 2 * down;
  let c = q.kids![k]!;
  if (c === null) c = q.kids![k] = { x0: q.x0 + right * h, y0: q.y0 + down * h, size: h, n: 0, cx: 0, cy: 0, body: null, kids: null };
  insert(c, bodies, i, depth + 1);
}

function sum(q: Quad, bodies: Body[]): void {
  let n = 0, x = 0, y = 0;
  if (q.body !== null) {
    for (const i of q.body) { n++; x += bodies[i]!.x; y += bodies[i]!.y; }
  } else {
    for (const c of q.kids!) {
      if (c === null) continue;
      sum(c, bodies);
      n += c.n; x += c.cx * c.n; y += c.cy * c.n;
    }
  }
  q.n = n; q.cx = n > 0 ? x / n : 0; q.cy = n > 0 ? y / n : 0;
}

function repel(q: Quad, b: Body, i: number, alpha: number): void {
  let dx = q.cx - b.x, dy = q.cy - b.y;
  let l = dx * dx + dy * dy;
  if (q.body === null && (q.size * q.size) / l < THETA2) {
    b.vx += dx * CHARGE * alpha * q.n / l;
    b.vy += dy * CHARGE * alpha * q.n / l;
    return;
  }
  if (q.body !== null) {
    for (const j of q.body) {
      if (j === i) continue;
      dx = q.cx - b.x; dy = q.cy - b.y;
      if (dx === 0 && dy === 0) { dx = jiggle(i + j); dy = jiggle(i * 3 + j); }
      l = Math.max(dx * dx + dy * dy, 1);
      b.vx += dx * CHARGE * alpha / l;
      b.vy += dy * CHARGE * alpha / l;
    }
    return;
  }
  for (const c of q.kids!) if (c !== null && c.n > 0) repel(c, b, i, alpha);
}

// ---------- where new nodes start ----------

/**
 * Starting places for the bodies not yet placed: next to a placed body they are joined to, else on a spiral
 * around the middle of the placed ones (around 0,0 when none is). Each by its index and key, the same every time.
 */
export function seed(bodies: Array<Body & { placed: boolean; key: string }>, links: Array<[number, number]>, hash: (s: string) => number): void {
  const near = new Map<number, number[]>();
  for (const [s, t] of links) {
    if (s === t) continue;
    (near.get(s) ?? near.set(s, []).get(s)!).push(t);
    (near.get(t) ?? near.set(t, []).get(t)!).push(s);
  }
  const placed = bodies.filter(b => b.placed);
  let mx = 0, my = 0;
  for (const b of placed) { mx += b.x; my += b.y; }
  if (placed.length > 0) { mx /= placed.length; my /= placed.length; }
  const start = placed.length;
  let k = 0;
  // in rounds, so a chain of new nodes grows from the placed end
  for (let round = 0; round < 3; round++) {
    bodies.forEach((b, i) => {
      if (b.placed) return;
      const by = (near.get(i) ?? []).map(j => bodies[j]!).find(o => o.placed);
      if (by === undefined && round < 2) return;
      const a = (hash(b.key) % 3600) / 3600 * 2 * Math.PI;
      if (by !== undefined) {
        b.x = by.x + Math.cos(a) * DISTANCE * 0.5;
        b.y = by.y + Math.sin(a) * DISTANCE * 0.5;
      } else {
        const n = start + k++;
        const r = 12 * Math.sqrt(0.5 + n), t = n * Math.PI * (3 - Math.sqrt(5));
        b.x = mx + r * Math.cos(t);
        b.y = my + r * Math.sin(t);
      }
      b.placed = true;
      b.vx = 0; b.vy = 0;
    });
  }
}
