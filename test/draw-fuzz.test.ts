// Property test of the draw dialect: thousands of random draw blocks, seeded so a failure can be found again.
// Every well-written block draws with no error into a valid picture; a broken one gives a draw error, never a
// JS exception, and what was drawn before it stays valid; two blocks of the same shape move into each other
// with every picture on the way valid and of that shape.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { K, load, block, mold, type BlockCell, type Cell } from '../src/core/index.ts';
import { drawSvg, type El, type Spread } from '../src/host/draw.ts';
import { tweenTo, tweenAt, sameShape } from '../src/host/draw-tween.ts';
import { rng, Writer } from './draw-fuzz-gen.ts';
import '../src/host/paint-builtin.ts';

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;

const TAGS = new Set(['defs', 'g', 'polyline', 'polygon', 'rect', 'circle', 'ellipse', 'path', 'text', 'image', 'svg',
  'linearGradient', 'radialGradient', 'stop', 'clipPath', 'filter']);
/** Attributes that hold one number, and those of them SVG refuses below 0. */
const NUMBERS = new Set(['x', 'y', 'width', 'height', 'r', 'rx', 'ry', 'cx', 'cy', 'fx', 'fy', 'x1', 'y1', 'x2', 'y2',
  'stroke-width', 'font-size', 'opacity', 'offset', 'stop-opacity', 'flood-opacity', 'dx', 'dy', 'stdDeviation']);
const NOT_NEGATIVE = new Set(['width', 'height', 'r', 'rx', 'ry', 'stroke-width', 'font-size', 'opacity', 'stop-opacity',
  'flood-opacity', 'stdDeviation']);
const LISTS = new Set(['points', 'd', 'viewBox', 'transform', 'radius', 'gradientTransform']);

/** What is wrong with a picture, or null: every element, attribute and reference as SVG takes it. */
export function wrong(kids: El[]): string | null {
  const ids = new Map<string, string>();
  const refs: Array<{ id: string; on: string }> = [];
  const walk = (e: El): string | null => {
    if (!TAGS.has(e.tag) && !/^fe[A-Z][A-Za-z]*$/.test(e.tag)) return `unknown element ${e.tag}`;
    if (e.text !== undefined && e.tag !== 'text') return `${e.tag} holds text`;
    for (const [k, v] of Object.entries(e.attrs)) {
      if (!/^[a-zA-Z][a-zA-Z0-9:-]*$/.test(k)) return `${e.tag} has attribute ${k}`;
      if (typeof v !== 'string') return `${e.tag} ${k} is not text`;
      if (/\b(NaN|Infinity|undefined|null)\b/.test(v)) return `${e.tag} ${k}="${v}"`;
      if (NUMBERS.has(k) && !/%$/.test(v)) {
        const n = Number(v);
        if (v === '' || !Number.isFinite(n)) return `${e.tag} ${k}="${v}" is not a number`;
        if (NOT_NEGATIVE.has(k) && n < 0) return `${e.tag} ${k}="${v}" is below 0`;
      }
      if (LISTS.has(k)) {
        for (const t of v.match(/-?[\d.]+(?:e[-+]?\d+)?/gi) ?? []) if (!Number.isFinite(Number(t))) return `${e.tag} ${k}="${v}"`;
      }
      if (k === 'id') {
        if (ids.has(v)) return `id ${v} twice`;
        ids.set(v, e.tag);
      }
      for (const m of v.matchAll(/url\(#([^)]+)\)/g)) refs.push({ id: m[1]!, on: k });
    }
    for (const kid of e.kids) {
      const w = walk(kid);
      if (w !== null) return w;
    }
    return null;
  };
  for (const e of kids) {
    const w = walk(e);
    if (w !== null) return w;
  }
  // what each attribute may point at: a filter, a clip, or a gradient
  const AT: Record<string, string[]> = { filter: ['filter'], 'clip-path': ['clipPath'], fill: ['linearGradient', 'radialGradient'], stroke: ['linearGradient', 'radialGradient'] };
  for (const r of refs) {
    const tag = ids.get(r.id);
    if (tag === undefined) return `url(#${r.id}) points at nothing`;
    if (!(AT[r.on] ?? []).includes(tag)) return `${r.on} points at a ${tag}`;
  }
  return null;
}

/** Draws a block: the JS exception it throws is a failure, as is a picture that is not valid. */
function draw(given: string | BlockCell, spread: Spread = { x: 1, y: 1 }): { kids: El[]; error: string | null } {
  const src = typeof given === 'string' ? given : mold(given);
  let r: { kids: El[]; error: string | null };
  try {
    r = drawSvg(typeof given === 'string' ? b(given) : given, spread);
  } catch (e) {
    assert.fail(`${src}\nthrew ${(e as Error).stack}`);
  }
  const w = wrong(r.kids);
  assert.equal(w, null, `${src}\n${w}`);
  if (r.error !== null) {
    assert.match(r.error, /^draw: /, src);
    assert.doesNotMatch(r.error, /undefined|NaN|\[object|null/, src);
  }
  return r;
}

/** How a canvas may stretch a drawing: not at all, wide, narrow, to almost nothing or very far, its size known. */
const SPREADS: Spread[] = [{ x: 1, y: 1 }, { x: 2, y: 0.5, view: [240, 60] }, { x: 0.25, y: 3, view: [30, 360] },
  { x: 1e-6, y: 1, view: [1, 120] }, { x: 1000, y: 1000, view: [1e5, 1e5] }, { x: 1, y: 1, view: [120, 120] }];

const RUNS = 3000;

describe('draw fuzz', () => {
  test('a well-written block draws with no error into a valid picture, however the canvas stretches it', () => {
    for (let k = 0; k < RUNS; k++) {
      const src = new Writer(rng(1000 + k), rng(5000 + k)).block();
      const r = draw(src, SPREADS[k % SPREADS.length]);
      assert.equal(r.error, null, `${src}\n${r.error}`);
    }
  });

  test('a broken block gives a draw error, never an exception, and what it drew before is valid', () => {
    const junk = ['"s"', '[]', '[pen]', '1', '-1', '0.5', '1x2', '50%', 'none', 'foo', 'pen', 'box', 'linear', 'off',
      'closed', 'crop', '#{00}', '1.2.3', 'x:', '%f.png', 'clip', 'shadow', 'image', 'diamond', '0x0', '-1e12x1e12'];
    const junkCells = junk.map(j => b(j).s.data[0]!);
    const pick = rng(77);
    // a block's values, some dropped, doubled or replaced by junk, in inner blocks too
    const mangle = (blk: BlockCell): BlockCell => block(blk.s.data.slice(blk.i).flatMap((c): Cell[] => {
      const r = pick();
      if (r < 0.04) return [];
      if (r < 0.07) return [c, c];
      if (r < 0.11) return [junkCells[Math.floor(pick() * junkCells.length)]!];
      return [c.t === K.Block ? mangle(c as BlockCell) : c];
    }));
    for (let k = 0; k < RUNS; k++) {
      draw(mangle(b(new Writer(rng(9000 + k), rng(13000 + k)).block())), SPREADS[k % SPREADS.length]);
    }
  });

  test('two blocks of one shape move into each other, every picture on the way valid and of that shape', () => {
    let moved = 0;
    for (let k = 0; k < 800; k++) {
      const one = new Writer(rng(20000 + k), rng(30000 + k)).block();
      const two = new Writer(rng(20000 + k), rng(40000 + k)).block();
      const spread = SPREADS[k % SPREADS.length]!;
      const from = draw(one, spread);
      const to = draw(two, spread);
      if (from.error !== null || to.error !== null) continue;
      const t = tweenTo(b(one), from.kids, b(two), spread);
      if (t === null) continue;
      moved++;
      // a move starts where the old picture is and ends where the new one is: no number jumps
      const room = 1e-9 * 2 * Math.max(largest(b(one)), largest(b(two))) * Math.max(spread.x, spread.y) * 10 + 0.011;
      near(tweenAt(t, 1e-9).els, from.kids, room, `${one}\n->\n${two}\nwhere it starts`);
      near(tweenAt(t, 1 - 1e-9).els, to.kids, room, `${one}\n->\n${two}\nwhere it ends`);
      for (const part of [0.001, 0.1, 0.25, 0.5, 0.75, 0.9, 0.999]) {
        const at = tweenAt(t, part);
        const w = wrong(at.els);
        assert.equal(w, null, `${one}\n->\n${two}\nat ${part}: ${w}`);
        assert.ok(sameShape(at.els, t.toEls), `${one}\n->\n${two}\nat ${part}: another shape`);
        // a picture part of the way that cannot be drawn jumps to the end: a move that is not smooth
        assert.notEqual(at.block, t.to, `${one}\n->\n${two}\nat ${part}: jumps to the end`);
      }
      assert.deepEqual(tweenAt(t, 1).els, to.kids);
    }
    assert.ok(moved > 400, `only ${moved} of 800 moved`);
  });
});

/** The largest number of a block, as the drawing draws it: how far a number of it may move. */
function largest(blk: BlockCell): number {
  let most = 0;
  for (const c of blk.s.data.slice(blk.i)) {
    const ns = c.t === K.Block ? [largest(c as BlockCell)] : c.t === K.Pair ? [c.x, c.y] : c.t === K.Decimal ? [c.v] : c.t === K.Integer ? [Number(mold(c))] : [];
    for (const n of ns) most = Math.max(most, Math.min(1e15, Math.abs(n)));
  }
  return most;
}

/**
 * Fails when a number of a shape in a picture a billionth of the way from `end` is further than `room` from the
 * same number in `end`. What paints them (defs) may differ.
 */
function near(a: El[], end: El[], room: number, what: string, path = ''): void {
  a.forEach((p, k) => {
    const q = end[k]!;
    if (p.tag === 'defs') return;
    for (const [name, v] of Object.entries(p.attrs)) {
      // the window a crop cuts is the new one at once: a strip of icons never slides from one to the next
      if (!NUMBERS.has(name) || p.tag === 'svg') continue;
      if (Math.abs(Number(v) - Number(q.attrs[name])) > room) assert.fail(`${what}: ${path}/${p.tag} ${name} ${v} is not near ${q.attrs[name]}`);
    }
    near(p.kids, q.kids, room, what, `${path}/${p.tag}`);
  });
}
