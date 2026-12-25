// Property test of the draw dialect: thousands of random draw blocks, seeded so a failure can be found again.
// Every well-written block draws with no error into a valid picture; a broken one gives a draw error, never a
// JS exception, and what was drawn before it stays valid; two blocks of the same shape move into each other
// with every picture on the way valid and of that shape.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load, mold, type BlockCell } from '../src/core/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import { tweenTo, tweenAt, sameShape } from '../src/host/draw-tween.ts';
import { rng, Writer } from './draw-fuzz-gen.ts';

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
  const ids = new Set<string>();
  const refs: string[] = [];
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
        ids.add(v);
      }
      for (const m of v.matchAll(/url\(#([^)]+)\)/g)) refs.push(m[1]!);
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
  const lost = refs.find(r => !ids.has(r));
  return lost === undefined ? null : `url(#${lost}) points at nothing`;
}

/** Draws a block: the JS exception it throws is a failure, as is a picture that is not valid. */
function draw(src: string): { kids: El[]; error: string | null } {
  let r: { kids: El[]; error: string | null };
  try {
    r = drawSvg(b(src));
  } catch (e) {
    assert.fail(`${src}\nthrew ${(e as Error).stack}`);
  }
  const w = wrong(r.kids);
  assert.equal(w, null, `${src}\n${w}`);
  return r;
}

const RUNS = 3000;

describe('draw fuzz', () => {
  test('a well-written block draws with no error into a valid picture, the same each time', () => {
    for (let k = 0; k < RUNS; k++) {
      const src = new Writer(rng(1000 + k), rng(5000 + k)).block();
      const r = draw(src);
      assert.equal(r.error, null, `${src}\n${r.error}`);
      assert.deepEqual(drawSvg(b(src)), r, src);
    }
  });

  test('a broken block gives a draw error, never an exception, and what it drew before is valid', () => {
    const junk = ['"s"', '[]', '[pen]', '1', '-1', '0.5', '1x2', '50%', 'none', 'foo', 'pen', 'box', 'linear', 'off',
      'closed', 'crop', '#{00}', '1.2.3', 'x:', '%f.png', 'clip', 'shadow', 'image', 'diamond', '0x0', '-1e12x1e12'];
    const pick = rng(77);
    for (let k = 0; k < RUNS; k++) {
      const tokens = load(`[${new Writer(rng(9000 + k), rng(13000 + k)).block()}]`);
      // the block written again token by token, some tokens dropped, doubled or replaced by junk
      const src = (tokens.s.data[0] as BlockCell).s.data.length === 0 ? '' : moldEach(tokens.s.data[0] as BlockCell)
        .flatMap(t => {
          const r = pick();
          if (r < 0.04) return [];
          if (r < 0.07) return [t, t];
          if (r < 0.11) return [junk[Math.floor(pick() * junk.length)]!];
          return [t];
        }).join(' ');
      const r = draw(src);
      if (r.error !== null) assert.match(r.error, /^draw: /, src);
    }
  });

  test('two blocks of one shape move into each other, every picture on the way valid and of that shape', () => {
    let moved = 0;
    for (let k = 0; k < 800; k++) {
      const one = new Writer(rng(20000 + k), rng(30000 + k)).block();
      const two = new Writer(rng(20000 + k), rng(40000 + k)).block();
      const from = draw(one);
      const to = draw(two);
      if (from.error !== null || to.error !== null) continue;
      const t = tweenTo(b(one), from.kids, b(two), { x: 1, y: 1 });
      if (t === null) continue;
      moved++;
      for (const part of [0, 0.1, 0.25, 0.5, 0.75, 0.9]) {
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

/** Each value of a block written as Trebol writes it. */
function moldEach(blk: BlockCell): string[] {
  return blk.s.data.slice(blk.i).map(c => mold(c));
}
