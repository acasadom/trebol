// Paint as the add-on package trebol-paint, checked against what its documentation promises: without
// `import 'trebol-paint` the draw dialect has no gradients, shadows, clips or pictures; with it, they draw as
// the draw reference says; `trebol build` takes the package's JavaScript next to the page.
// The tests without the import run first: this process never installs paint by hand, only as an app does.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { load, context, intern, bindSeries, type BlockCell, type ObjectCell } from '../src/core/index.ts';
import { startHost, runSource, report } from '../src/host/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import { buildApp } from '../tools/bundle.ts';
import { buildAddOn } from '../tools/build-addons.ts';

const PAINT = fileURLToPath(new URL('../addons/paint/', import.meta.url));

type Drawn = { kids: El[]; error: string | null };

/** Draws a block of draw commands; `spread` stretches points as a stretched canvas does. */
const draw = (src: string, ids = 'cv', spread = { x: 1, y: 1 }): Drawn =>
  drawSvg(load(`[${src}]`).s.data[0]! as BlockCell, spread, ids) as Drawn;

/** Draws a block whose words are set as given, as a canvas's block is bound to its program's words. */
function drawWith(src: string, words: Record<string, string>): Drawn {
  const blk = load(`[${src}]`).s.data[0]! as BlockCell;
  const names = Object.keys(words);
  bindSeries(blk.s, context(names.map(n => intern(n)), names.map(n => load(words[n]!).s.data[0]!)));
  return drawSvg(blk, { x: 1, y: 1 }, 'cv') as Drawn;
}

/** The elements as compact text: tag[attr=value ...]{kids} "text". */
const show = (els: El[]): string => els.map(e => {
  const a = Object.entries(e.attrs).map(([k, v]) => `${k}=${v}`).join(' ');
  return `${e.tag}[${a}]${e.kids.length > 0 ? `{${show(e.kids)}}` : ''}${e.text !== undefined ? ` "${e.text}"` : ''}`;
}).join(' ');

/** Every element of a drawing, depth first. */
function all(els: El[]): El[] {
  const out: El[] = [];
  const walk = (es: El[]) => { for (const e of es) { out.push(e); walk(e.kids); } };
  walk(els);
  return out;
}
const defs = (d: Drawn): El[] => all(d.kids.filter(e => e.tag === 'defs'));
const shapes = (d: Drawn): El[] => all(d.kids.filter(e => e.tag !== 'defs'))
  .filter(e => ['rect', 'circle', 'ellipse', 'polyline', 'polygon', 'path', 'text', 'image', 'line'].includes(e.tag));
const byId = (d: Drawn, url: unknown): El | undefined => {
  const m = /^url\(#(.+)\)$/.exec(String(url ?? ''));
  return m ? all(d.kids).find(e => e.attrs.id === m[1]) : undefined;
};
const ok = (src: string, ids?: string, spread?: { x: number; y: number }): Drawn => {
  const d = draw(src, ids, spread);
  assert.equal(d.error, null, `${src}: ${d.error}`);
  return d;
};
const stops = (g: El): Array<[number, string, number]> =>
  g.kids.filter(k => k.tag === 'stop').map(s => [Number(s.attrs.offset), String(s.attrs['stop-color']), Number(s.attrs['stop-opacity'] ?? 1)]);

/** A folder with node_modules/trebol-paint in it, as `npm install trebol-paint` puts it. */
async function withPaint(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'trebol-paint-bb-'));
  await mkdir(join(dir, 'node_modules'));
  await symlink(PAINT, join(dir, 'node_modules', 'trebol-paint'), 'dir');
  return dir;
}

/** Runs a program as the file app.trb of `dir`: the error it gives, or null. */
async function run(dir: string, src: string): Promise<string | null> {
  let failed: string | null = null;
  const file = pathToFileURL(join(dir, 'app.trb')).href;
  const host = startHost({
    onError: e => { failed = report(e); },
    loader: { base: file, read: href => readFile(fileURLToPath(href), 'utf8') },
  });
  try {
    await runSource(host, src, file);
  } catch (e) {
    return e instanceof Error ? e.message : report(e as ObjectCell);
  }
  return failed;
}

const files = (root: string): string[] => readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter(f => statSync(join(root, f)).isFile());

let dir = '';
const temps: string[] = [];
before(async () => {
  await buildAddOn('paint');
  dir = await withPaint();
  temps.push(dir);
});
after(async () => {
  for (const t of temps) await rm(t, { recursive: true, force: true });
});

describe('an app without import \'trebol-paint', () => {
  test('a program that never imports it runs, and its drawings know no shadow, clip or image', async () => {
    assert.equal(await run(dir, 'x: 1 + 1'), null);
    assert.equal(draw('shadow 0x4 8 0 black 20% box 0x0 10x10').error, 'draw: unknown command shadow');
    assert.equal(draw('shadow off').error, 'draw: unknown command shadow');
    assert.equal(draw('clip 0x0 10x10 [box 0x0 20x20]').error, 'draw: unknown command clip');
    assert.equal(draw('image %a.png 0x0 10x10').error, 'draw: unknown command image');
    assert.equal(draw('image http://example.org/a.png').error, 'draw: unknown command image');
  });

  test('linear and radial after a pen are not a color', () => {
    for (const src of ['pen linear red blue line 0x0 1x1', 'fill-pen linear red blue box 0x0 1x1',
      'pen radial white sky 50x50 40', 'fill-pen radial red blue circle 5x5 5']) {
      const kind = src.split(' ')[1]!;
      assert.match(draw(src).error ?? '', new RegExp(`\\b${kind} is not a color\\b`), src);
    }
  });

  test('the errors never name the add-on or its import', () => {
    for (const src of ['shadow 0x4 box 0x0 1x1', 'clip 0x0 1x1', 'image %a.png', 'fill-pen linear red blue', 'pen radial red blue']) {
      const e = draw(src).error ?? '';
      assert.ok(e !== '', src);
      assert.doesNotMatch(e, /trebol-paint|import|add-on|addon|gradient/i, src);
    }
  });

  test('the canvas stops at the paint: what comes before is drawn, nothing after', () => {
    const d = draw('box 0x0 1x1 circle 5x5 2 shadow 0x2 box 2x2 3x3 circle 1x1 1');
    assert.equal(d.error, 'draw: unknown command shadow');
    assert.deepEqual(d.kids.map(e => e.tag), ['rect', 'circle']);
    const g = draw('box 0x0 1x1 fill-pen linear red blue box 2x2 3x3');
    assert.notEqual(g.error, null);
    assert.deepEqual(g.kids.map(e => e.tag), ['rect']);
  });

  test('what is not paint draws with no error, and with no gradients, filters or clips', () => {
    const d = ok('pen red fill-pen blue 50% box 0x0 10x10 4 circle 5x5 2 line 0x0 5x5 text 0x0 "a" push [translate 1x1 rotate 10 triangle 0x0 1x0 0x1]');
    assert.equal(all(d.kids).filter(e => /Gradient|filter|clipPath/.test(e.tag)).length, 0);
  });

  test('a built app that never imports it gets none of the package', async () => {
    const app = await withPaint();
    temps.push(app);
    const src = join(app, 'src');
    await mkdir(src);
    await writeFile(join(src, 'app.trb'), 'Trebol [title: "Plain"]\nview [canvas 10x10 [box 0x0 10x10]]\n');
    await buildApp(src, join(app, 'out'));
    const out = files(join(app, 'out'));
    assert.ok(!out.some(f => f.includes('trebol-paint')), out.join(', '));
  });
});

describe('import \'trebol-paint', () => {
  before(async () => {
    assert.equal(await run(dir, "import 'trebol-paint"), null);
  });

  test('after it, gradients, shadows, clips and pictures draw with no error', () => {
    ok('fill-pen linear red blue box 0x0 10x10 fill-pen radial red blue circle 5x5 5 pen linear red blue line 0x0 10x0');
    ok('shadow 0x4 8 0 black 20% box 0x0 10x10 shadow off circle 5x5 2');
    ok('clip 0x0 10x10 [box 0x0 20x20] clip 0x0 5x5 intersect box 0x0 5x5');
    ok('image %a.png 0x0 10x10 50% image %a.png 0x0 60x80 crop 10x20 30x40');
  });

  test('importing it again, in the same program or another, changes nothing and gives the same module', async () => {
    const before = show(ok('shadow 0x4 fill-pen linear red blue clip 0x0 5x5 box 0x0 10x10 image %a.png').kids);
    assert.equal(await run(dir, "a: import 'trebol-paint b: import 'trebol-paint if not same? a b [do make error! \"two modules\"]"), null);
    assert.equal(await run(dir, "import 'trebol-paint import 'trebol-paint"), null);
    assert.equal(show(ok('shadow 0x4 fill-pen linear red blue clip 0x0 5x5 box 0x0 10x10 image %a.png').kids), before);
  });

  test('install is not a word of the module', async () => {
    assert.equal(await run(dir, "m: import 'trebol-paint if find words-of m 'install [do make error! \"install is a word\"]"), null);
  });

  test('the package is found in the first node_modules going up from the importing file', async () => {
    const deep = join(dir, 'screens', 'one', 'two');
    await mkdir(deep, { recursive: true });
    assert.equal(await run(deep, "import 'trebol-paint"), null);
  });

  test('with no node_modules/trebol-paint above the file, the import fails', async () => {
    const bare = await mkdtemp(join(tmpdir(), 'trebol-no-paint-'));
    temps.push(bare);
    assert.notEqual(await run(bare, "import 'trebol-paint"), null);
  });
});

describe('gradients', () => {
  test('fill-pen linear with two colors fills the shape with a linear gradient of those colors', () => {
    const d = ok('fill-pen linear red blue box 0x0 10x10');
    const rect = shapes(d)[0]!;
    const g = byId(d, rect.attrs.fill);
    assert.equal(g?.tag, 'linearGradient');
    const s = stops(g!);
    assert.equal(s.length, 2);
    assert.deepEqual(s.map(x => x[0]), [0, 1]);
    assert.match(s[0]![1], /red/);
    assert.match(s[1]![1], /blue/);
    assert.ok(defs(d).includes(g!), 'the gradient is in the defs');
  });

  test('pen linear strokes with a gradient, and a radial fills with a radial one', () => {
    const p = ok('pen linear red blue line 0x0 10x5');
    assert.equal(byId(p, shapes(p)[0]!.attrs.stroke)?.tag, 'linearGradient');
    const r = ok('fill-pen radial white sky circle 5x5 5');
    assert.equal(byId(r, shapes(r)[0]!.attrs.fill)?.tag, 'radialGradient');
  });

  test('colors with no number spread evenly between the ones that have one', () => {
    const g = (src: string) => { const d = ok(`fill-pen linear ${src} box 0x0 1x1`); return stops(byId(d, shapes(d)[0]!.attrs.fill)!).map(s => s[0]); };
    assert.deepEqual(g('red green blue'), [0, 0.5, 1]);
    assert.deepEqual(g('red green 0.8 blue'), [0, 0.8, 1]);
    assert.deepEqual(g('red blue 0.6 green yellow'), [0, 0.6, 0.8, 1]);
    assert.deepEqual(g('red 0.2 blue green 0.6'), [0.2, 0.4, 0.6]);
  });

  test('a number below 0 or above 1 counts as 0 or 1; one smaller than an earlier one stands where that one does', () => {
    const g = (src: string) => { const d = ok(`fill-pen linear ${src} box 0x0 1x1`); return stops(byId(d, shapes(d)[0]!.attrs.fill)!).map(s => s[0]); };
    assert.deepEqual(g('red -2 blue 3'), [0, 1]);
    assert.deepEqual(g('red 0.7 blue 0.3'), [0.7, 0.7]);
    assert.deepEqual(g('red green 1.5 blue -2'), [0, 1, 1]);
  });

  test('a percent after a color is how much of it shows', () => {
    const d = ok('fill-pen linear red 50% blue 0% box 0x0 1x1');
    assert.deepEqual(stops(byId(d, shapes(d)[0]!.attrs.fill)!).map(s => s[2]), [0.5, 0]);
    const p = ok('fill-pen linear red 25% 0.4 blue box 0x0 1x1');
    assert.deepEqual(stops(byId(p, shapes(p)[0]!.attrs.fill)!).map(s => [s[0], s[2]]), [[0.4, 0.25], [1, 1]]);
  });

  test('a gradient needs two colors or more', () => {
    for (const src of ['fill-pen linear box 0x0 1x1', 'fill-pen linear red box 0x0 1x1', 'pen radial blue circle 1x1 1']) {
      assert.notEqual(draw(src).error, null, src);
    }
  });

  test('points place a linear gradient in the canvas from start to end', () => {
    const d = ok('fill-pen linear red blue 0x0 12x6 box 0x0 100x100');
    const g = byId(d, shapes(d)[0]!.attrs.fill)!;
    assert.equal(g.attrs.gradientUnits, 'userSpaceOnUse');
    assert.deepEqual([g.attrs.x1, g.attrs.y1, g.attrs.x2, g.attrs.y2].map(Number), [0, 0, 12, 6]);
  });

  test('points place a radial gradient at a center with a radius, from a focal point if given', () => {
    const d = ok('fill-pen radial red blue 5x6 3 2x1 circle 5x5 5');
    const g = byId(d, shapes(d)[0]!.attrs.fill)!;
    assert.equal(g.attrs.gradientUnits, 'userSpaceOnUse');
    assert.deepEqual([g.attrs.cx, g.attrs.cy, g.attrs.r, g.attrs.fx, g.attrs.fy].map(Number), [5, 6, 3, 2, 1]);
    const n = ok('fill-pen radial red blue 5x6 3 circle 5x5 5');
    const h = byId(n, shapes(n)[0]!.attrs.fill)!;
    assert.deepEqual([h.attrs.cx, h.attrs.cy, h.attrs.r].map(Number), [5, 6, 3]);
  });

  test('a stretched canvas spreads the points of a gradient but not its radius', () => {
    const d = ok('fill-pen radial red blue 10x10 5 circle 10x10 5', 'cv', { x: 3, y: 1 });
    const g = byId(d, shapes(d)[0]!.attrs.fill)!;
    assert.deepEqual([g.attrs.cx, g.attrs.cy, g.attrs.r].map(Number), [30, 10, 5]);
    const l = ok('fill-pen linear red blue 0x0 10x10 box 0x0 10x10', 'cv', { x: 2, y: 1 });
    const h = byId(l, shapes(l)[0]!.attrs.fill)!;
    assert.deepEqual([h.attrs.x1, h.attrs.x2, h.attrs.y2].map(Number), [0, 20, 10]);
  });

  test('pad keeps the end colors, repeat starts again, reflect runs back', () => {
    const spread = (word: string) => {
      const d = ok(`fill-pen linear red blue 0x0 12x0 ${word} box 0x0 100x10`);
      return byId(d, shapes(d)[0]!.attrs.fill)!.attrs.spreadMethod;
    };
    assert.equal(spread('repeat'), 'repeat');
    assert.equal(spread('reflect'), 'reflect');
    assert.ok([undefined, 'pad'].includes(spread('pad') as string | undefined));
    assert.ok([undefined, 'pad'].includes(spread('') as string | undefined));
  });

  test('a radius of 0 is a gradient, below 0 an error', () => {
    ok('fill-pen radial red blue 5x5 0 circle 5x5 5');
    assert.notEqual(draw('fill-pen radial red blue 5x5 -3 circle 5x5 5').error, null);
  });

  test('diamond is an error that says so', () => {
    assert.match(draw('fill-pen diamond red blue box 0x0 1x1').error ?? '', /diamond/);
  });

  test('a word that is neither a color nor a command is an error that names it', () => {
    assert.match(draw('fill-pen linear red splat blue box 0x0 1x1').error ?? '', /splat/);
  });

  test('a pen gradient on a flat or upright line takes the line\'s length and thickness as its box', () => {
    const flat = ok('pen linear red blue line 0x5 10x5');
    const g = byId(flat, shapes(flat)[0]!.attrs.stroke)!;
    assert.equal(g.attrs.gradientUnits, 'userSpaceOnUse', 'a box with no height cannot hold a gradient of its own');
    assert.deepEqual([g.attrs.x1, g.attrs.x2].map(Number), [0, 10]);
    const up = ok('pen linear red blue line 5x0 5x10');
    const h = byId(up, shapes(up)[0]!.attrs.stroke)!;
    assert.equal(h.attrs.gradientUnits, 'userSpaceOnUse');
    // left to right across the upright line is across its thickness, 1 wide around x 5
    assert.deepEqual([h.attrs.x1, h.attrs.x2].map(Number), [4.5, 5.5]);
    const thick = ok('pen linear red blue line-width 4 line 5x0 5x10');
    const k = byId(thick, shapes(thick)[0]!.attrs.stroke)!;
    assert.deepEqual([k.attrs.x1, k.attrs.x2].map(Number), [3, 7]);
  });

  test('a pen gradient lies across text too', () => {
    const d = ok('pen linear red blue text 0x0 "Cog & Chain"');
    const t = shapes(d).find(e => e.tag === 'text')!;
    assert.match(String(t.attrs.fill ?? t.attrs.stroke), /^url\(#/);
  });

  test('two canvases on one page get gradients of their own ids', () => {
    const a = ok('fill-pen linear red blue box 0x0 1x1', 'one');
    const b = ok('fill-pen linear red blue box 0x0 1x1', 'two');
    const ia = defs(a).map(e => e.attrs.id).filter(Boolean);
    const ib = defs(b).map(e => e.attrs.id).filter(Boolean);
    assert.ok(ia.length > 0 && ib.length > 0);
    assert.equal(ia.filter(i => ib.includes(i)).length, 0, `${ia} / ${ib}`);
  });

  test('a thousand shapes with gradients draw with no error, in reasonable time', () => {
    const parts: string[] = [];
    for (let i = 0; i < 1000; i++) parts.push(`fill-pen linear red ${i % 7 / 7} blue box ${i}x0 ${i + 1}x10`);
    const t = performance.now();
    const d = ok(parts.join(' '));
    const ms = performance.now() - t;
    assert.equal(shapes(d).length, 1000);
    assert.equal(new Set(shapes(d).map(s => s.attrs.fill)).size, 1000, 'each shape has its own gradient');
    assert.ok(ms < 3000, `${ms} ms`);
  });
});

describe('shadow', () => {
  const filterOf = (d: Drawn, e: El) => byId(d, e.attrs.filter);

  test('casts a shadow under every shape drawn after it: shapes, lines, text and pictures', () => {
    const d = ok('box 0x0 1x1 shadow 0x4 8 0 black 20% box 0x0 10x10 line 0x0 5x5 text 0x0 "a" image %a.png 0x0 4x4');
    const [plain, ...rest] = shapes(d);
    assert.equal(plain!.attrs.filter, undefined, 'a shape before it has none');
    assert.equal(rest.length, 4);
    for (const e of rest) assert.equal(filterOf(d, e)?.tag, 'filter', e.tag);
  });

  test('shadow off stops them, and a push keeps the ones it casts to itself', () => {
    const d = ok('shadow 0x2 circle 5x5 2 shadow off box 0x0 1x1');
    assert.notEqual(shapes(d)[0]!.attrs.filter, undefined);
    assert.equal(shapes(d)[1]!.attrs.filter, undefined);
    const p = ok('push [shadow 0x2 box 0x0 1x1] box 2x2 3x3');
    assert.notEqual(shapes(p)[0]!.attrs.filter, undefined);
    assert.equal(shapes(p)[1]!.attrs.filter, undefined);
  });

  test('the offset is how far it falls', () => {
    const d = ok('shadow 3x7 box 0x0 1x1');
    const f = filterOf(d, shapes(d)[0]!)!;
    const off = all([f]).find(e => e.tag === 'feOffset' || e.tag === 'feDropShadow')!;
    assert.deepEqual([off.attrs.dx, off.attrs.dy].map(Number), [3, 7]);
  });

  test('without a color it is black, a third of it showing; a color and a percent set it', () => {
    const flood = (src: string) => {
      const d = ok(`${src} box 0x0 1x1`);
      const f = filterOf(d, shapes(d)[0]!)!;
      const e = all([f]).find(x => x.tag === 'feFlood' || x.tag === 'feDropShadow')!;
      return [String(e.attrs['flood-color']), Number(e.attrs['flood-opacity'])] as const;
    };
    const [c, o] = flood('shadow 0x2');
    assert.match(c, /black/);
    assert.ok(Math.abs(o - 1 / 3) < 0.001, String(o));
    const [c2, o2] = flood('shadow 0x2 4 0 red 50%');
    assert.match(c2, /red/);
    assert.equal(o2, 0.5);
  });

  test('a percent above 100% shows all of the color, below 0 none', () => {
    const same = (a: string, b: string) => assert.equal(show(ok(`${a} box 0x0 1x1`).kids), show(ok(`${b} box 0x0 1x1`).kids), `${a} = ${b}`);
    same('shadow 0x2 4 0 red 150%', 'shadow 0x2 4 0 red 100%');
    same('shadow 0x2 4 0 red -10%', 'shadow 0x2 4 0 red 0%');
  });

  test('a blur below 0 counts as 0 and above 470 as 470; a spread past 470 either way as 470', () => {
    const same = (a: string, b: string) => assert.equal(show(ok(`${a} box 0x0 1x1`).kids), show(ok(`${b} box 0x0 1x1`).kids), `${a} = ${b}`);
    same('shadow 0x2 -5', 'shadow 0x2 0');
    same('shadow 0x2 9999', 'shadow 0x2 470');
    same('shadow 0x2 10 9999', 'shadow 0x2 10 470');
    same('shadow 0x2 10 -9999', 'shadow 0x2 10 -470');
    assert.notEqual(show(ok('shadow 0x2 10 box 0x0 1x1').kids), show(ok('shadow 0x2 0 box 0x0 1x1').kids), 'blur changes it');
  });

  test('a blur of 0 and a huge offset draw with no error', () => {
    ok('shadow 0x2 0 0 box 0x0 1x1');
    ok('shadow 999999999x-999999999 box 0x0 1x1');
    ok('shadow 0x0 box 0x0 1x1');
  });

  test('shadows add up, and inset casts one inside the shape', () => {
    const one = ok('shadow 0x2 box 0x0 1x1');
    const two = ok('shadow 0x2 shadow 0x8 20 0 black 10% box 0x0 1x1');
    const n = (d: Drawn) => all([filterOf(d, shapes(d)[0]!)!]).filter(e => e.tag === 'feOffset' || e.tag === 'feDropShadow').length;
    assert.equal(n(one), 1);
    assert.equal(n(two), 2);
    const inset = ok('shadow 0x2 4 0 black inset box 0x0 1x1');
    assert.notEqual(show(inset.kids), show(ok('shadow 0x2 4 0 black box 0x0 1x1').kids));
  });

  test('a word after the offset that is no number, color or inset is read as the next command', () => {
    const d = ok('shadow 0x2 4 circle 5x5 2 box 0x0 1x1');
    assert.deepEqual(shapes(d).map(e => e.tag), ['circle', 'rect']);
    assert.ok(shapes(d).every(e => e.attrs.filter !== undefined));
  });
});

describe('clip', () => {
  const clipOf = (d: Drawn, e: El) => byId(d, e.attrs['clip-path']);

  test('shows what is drawn after it only inside the box', () => {
    const d = ok('box 0x0 1x1 clip 10x10 90x50 box 0x0 100x100 circle 5x5 2');
    const [before, ...after] = shapes(d);
    assert.equal(before!.attrs['clip-path'], undefined);
    for (const e of after) assert.equal(clipOf(d, e)?.tag, 'clipPath', e.tag);
    const c = clipOf(d, after[0]!)!;
    const nums = (JSON.stringify(c.kids.map(k => k.attrs)).match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    for (const n of [10, 90, 50]) assert.ok(nums.includes(n), String(nums));
  });

  test('with a block after it, only that block is clipped', () => {
    const d = ok('clip 0x0 10x10 [box 0x0 20x20] box 1x1 2x2');
    const [inside, outside] = shapes(d);
    assert.notEqual(clipOf(d, inside!), undefined);
    assert.equal(outside!.attrs['clip-path'], undefined);
  });

  test('what the block sets ends with it, as in a push', () => {
    const d = ok('pen blue clip 0x0 10x10 [pen red fill-pen red box 0x0 5x5] box 1x1 2x2');
    const after = shapes(d)[1]!;
    assert.match(String(after.attrs.stroke), /blue/);
    assert.equal(after.attrs.fill, 'none');
  });

  test('a push keeps its own clip', () => {
    const d = ok('push [clip 0x0 5x5 box 0x0 10x10] box 1x1 2x2');
    assert.notEqual(shapes(d)[0]!.attrs['clip-path'], undefined);
    assert.equal(shapes(d)[1]!.attrs['clip-path'], undefined);
  });

  test('replace is the default; intersect, union, xor and exclude each join the clip in force their own way', () => {
    const at = (mode: string) => show(ok(`clip 0x0 6x6 clip 4x0 10x6 ${mode} box 0x0 10x6`).kids);
    assert.equal(at('replace'), at(''));
    const outs = ['replace', 'intersect', 'union', 'xor', 'exclude'].map(at);
    assert.equal(new Set(outs).size, 5, 'every mode draws differently');
  });

  test('clip inside clip, nested in blocks and pushes, draws with no error', () => {
    const d = ok('clip 0x0 50x50 [clip 10x10 40x40 intersect [push [clip 20x20 30x30 union [box 0x0 50x50]]]] box 0x0 1x1');
    assert.notEqual(shapes(d)[0]!.attrs['clip-path'], undefined);
    assert.equal(shapes(d)[1]!.attrs['clip-path'], undefined);
  });

  test('the box keeps its place when a translate comes after it, and moves with one before it', () => {
    // translate 5x5 after the clip: in the moved space the box 0x0..10x10 is at -5x-5..5x5
    const after = ok('clip 0x0 10x10 translate 5x5 box 0x0 1x1');
    const before = ok('translate 5x5 clip 0x0 10x10 box 0x0 1x1');
    const box = (d: Drawn) => JSON.stringify(clipOf(d, shapes(d)[0]!)!.kids.map(k => k.attrs));
    assert.match(box(after), /-5/);
    assert.doesNotMatch(box(before), /-5/);
  });

  test('a block right after clip, with no corners, is an error that says so', () => {
    assert.match(draw('clip [box 0x0 1x1]').error ?? '', /clip/);
  });

  test('a word after the corners that is no mode is read as the next command', () => {
    const d = ok('clip 0x0 5x5 circle 2x2 1');
    assert.notEqual(shapes(d)[0]!.attrs['clip-path'], undefined);
  });
});

describe('image', () => {
  const img = (d: Drawn) => shapes(d).find(e => e.tag === 'image');

  test('a file with two corners fills their box', () => {
    const i = img(ok('image %logo.png 10x10 90x70'))!;
    assert.match(String(i.attrs.href), /logo\.png$/);
    assert.deepEqual([i.attrs.x, i.attrs.y, i.attrs.width, i.attrs.height].map(Number), [10, 10, 80, 60]);
  });

  test('a url draws from that address', () => {
    assert.equal(img(ok('image http://example.org/a.png 0x0 2x2'))!.attrs.href, 'http://example.org/a.png');
  });

  test('a word set to a file draws it; set to anything else, an error that names the word', () => {
    const d = drawWith('image pic 0x0 4x4', { pic: '%b.png' });
    assert.equal(d.error, null);
    assert.match(String(img(d)!.attrs.href), /b\.png$/);
    assert.match(drawWith('image n 0x0 4x4', { n: '5' }).error ?? '', /\bn\b/);
  });

  test('with one corner it sits there, with none at 0x0', () => {
    const one = img(ok('image %a.png 7x9'))!;
    assert.deepEqual([one.attrs.x, one.attrs.y].map(Number), [7, 9]);
    const none = img(ok('image %a.png'))!;
    assert.deepEqual([none.attrs.x ?? 0, none.attrs.y ?? 0].map(Number), [0, 0]);
  });

  test('the corners may come in any order; two in the same place draw nothing', () => {
    assert.equal(show(ok('image %a.png 10x10 0x0').kids), show(ok('image %a.png 0x0 10x10').kids));
    assert.equal(show(ok('image %a.png 10x0 0x10').kids), show(ok('image %a.png 0x0 10x10').kids));
    const same = img(ok('image %a.png 5x5 5x5'));
    assert.ok(same === undefined || Number(same.attrs.width) === 0 || Number(same.attrs.height) === 0);
  });

  test('a percent shows that much of it, kept from 0% to 100%', () => {
    const op = (p: string) => Number(img(ok(`image %a.png 0x0 1x1 ${p}`))!.attrs.opacity ?? 1);
    assert.equal(op('50%'), 0.5);
    assert.equal(op('150%'), 1);
    assert.equal(op('-20%'), 0);
  });

  test('crop needs a size bigger than 0x0', () => {
    ok('image %a.png 0x0 10x10 crop 32x0 32x32');
    assert.notEqual(draw('image %a.png 0x0 10x10 crop 0x0 0x0').error, null);
    assert.notEqual(draw('image %a.png 0x0 10x10 crop 0x0 -4x4').error, null);
  });

  test('a key color and four corners are errors that say why', () => {
    assert.match(draw('image %a.png 0x0 10x10 255.0.0').error ?? '', /key color/);
    assert.match(draw('image %a.png 0x0 10x0 0x10 10x10').error ?? '', /skew/);
  });

  test('shadows and clips reach it as they reach any shape', () => {
    const i = img(ok('shadow 0x2 clip 0x0 5x5 image %a.png 0x0 10x10'))!;
    assert.notEqual(i.attrs.filter, undefined);
    assert.notEqual(i.attrs['clip-path'], undefined);
  });

  test('a bad address is drawn as an address, with no error while drawing', () => {
    ok('image http://invalid.invalid/nothing.png 0x0 10x10');
    ok('image %does/not/exist.png 0x0 10x10');
  });

  test('a stretched canvas spreads its corners', () => {
    const i = img(ok('image %a.png 10x10 20x20', 'cv', { x: 2, y: 1 }))!;
    assert.deepEqual([i.attrs.x, i.attrs.width].map(Number), [20, 20]);
  });
});

describe('trebol build of an app that imports trebol-paint', () => {
  test('copies the package\'s JavaScript next to the page, under the same node_modules/ path', async () => {
    const app = await withPaint();
    temps.push(app);
    const src = join(app, 'src');
    await mkdir(src);
    await writeFile(join(src, 'app.trb'), "Trebol [title: \"Painted\"]\nimport 'trebol-paint\nview [canvas 10x10 [shadow 0x1 box 0x0 10x10]]\n");
    await buildApp(src, join(app, 'out'));
    const out = files(join(app, 'out'));
    const js = out.filter(f => f.startsWith(join('node_modules', 'trebol-paint')) && f.endsWith('.js'));
    assert.ok(js.length > 0, out.join(', '));
    for (const f of js) assert.ok(existsSync(join(PAINT, f.slice(join('node_modules', 'trebol-paint').length + 1))), f);
    for (const f of js) assert.deepEqual(readFileSync(join(app, 'out', f)), readFileSync(join(PAINT, f.slice(join('node_modules', 'trebol-paint').length + 1))));
  });
});
