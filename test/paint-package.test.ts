// trebol-paint, the package of addons/paint: without it the draw dialect has no paint; `import 'trebol-paint`
// installs it from node_modules, built or from its source, and draws what paint drew when it was part of the
// dialect; `trebol build` takes its JavaScript next to the page; it refuses a host it was not written for.
// This file never installs paint by hand: each test gets it only as an app does.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { load, type ObjectCell } from '../src/core/index.ts';
import { startHost, runSource, report } from '../src/host/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import { extendDraw } from '../src/host/draw-ext.ts';
import { host as addOnHost } from '../src/host/addons.ts';
import { buildApp } from '../tools/bundle.ts';
import { buildAddOn } from '../tools/build-addons.ts';

const PAINT = fileURLToPath(new URL('../addons/paint/', import.meta.url));
const draw = (src: string) => drawSvg(load(`[${src}]`).s.data[0]!, { x: 1, y: 1 }, 'cv');
const show = (els: El[]): string => els.map(e => {
  const a = Object.entries(e.attrs).map(([k, v]) => `${k}=${v}`).join(' ');
  return `${e.tag}[${a}]${e.kids.length > 0 ? `{${show(e.kids)}}` : ''}${e.text !== undefined ? ` "${e.text}"` : ''}`;
}).join(' ');

/** Drawings that use every part of paint, and one that uses none. */
const PAINTED = [
  'fill-pen linear red blue box 0x0 10x10 fill-pen radial red blue circle 5x5 5',
  'pen linear red blue line 0x0 10x0',
  'shadow 0x4 8 0 black 20% box 0x0 10x10 shadow off circle 5x5 2',
  'clip 0x0 10x10 [box 0x0 20x20] clip 0x0 5x5 intersect box 0x0 5x5',
  'image %a.png 0x0 10x10 50% image %a.png 0x0 60x80 crop 10x20 30x40',
  'push [shadow 1x1 clip 2x2 8x8 fill-pen linear red blue 0x0 10x0 repeat box 0x0 10x10] text 0x0 "a"',
];

/** A folder with node_modules/trebol-paint in it, as npm install puts it: a link to addons/paint. */
async function withPaint(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'trebol-paint-'));
  await mkdir(join(dir, 'node_modules'));
  await symlink(PAINT, join(dir, 'node_modules', 'trebol-paint'), 'dir');
  return dir;
}

/** Runs a program whose file is in `dir`; the error it gives, or null. */
async function run(dir: string, src: string, importJs?: (href: string) => Promise<Record<string, unknown>>): Promise<string | null> {
  let failed: string | null = null;
  const host = startHost({
    onError: e => { failed = report(e); },
    loader: { base: pathToFileURL(join(dir, 'app.trb')).href, read: href => readFile(fileURLToPath(href), 'utf8'), importJs },
  });
  try {
    await runSource(host, src, pathToFileURL(join(dir, 'app.trb')).href);
  } catch (e) {
    return e instanceof Error ? e.message : report(e as ObjectCell);
  }
  return failed;
}

let dir = '';
before(async () => {
  await buildAddOn('paint');
  dir = await withPaint();
});
after(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('without trebol-paint', () => {
  test('the draw dialect has no paint, and its errors do not name the add-on', () => {
    extendDraw({ name: 'paint' });
    assert.equal(draw('shadow 0x4 box 0x0 10x10').error, 'draw: unknown command shadow');
    assert.equal(draw('clip 0x0 10x10 box 0x0 10x10').error, 'draw: unknown command clip');
    assert.equal(draw('image %a.png').error, 'draw: unknown command image');
    assert.match(draw('fill-pen linear red blue box 0x0 10x10').error ?? '', /^draw: linear is not a color; fill-pen takes /);
    assert.match(draw('pen radial red blue').error ?? '', /^draw: radial is not a color; pen takes /);
    assert.doesNotMatch(draw('pen splat').error ?? '', /gradient|paint/);
    // what is not paint draws as always
    assert.equal(draw('pen red fill-pen blue box 0x0 10x10 circle 5x5 2 text 0x0 "a"').error, null);
  });
});

describe('import \'trebol-paint', () => {
  test('the built package installs paint, and it draws what paint drew as part of the dialect', async () => {
    // the drawings of the source, installed by hand, are the reference: draw-paint-addon-spec pins them to the old dialect
    const { install } = await import(pathToFileURL(join(PAINT, 'src', 'paint.ts')).href) as { install: (h: unknown) => void };
    install(addOnHost);
    const expected = PAINTED.map(p => show(draw(p).kids));
    extendDraw({ name: 'paint' });
    assert.equal(draw(PAINTED[2]!).error, 'draw: unknown command shadow');
    assert.equal(await run(dir, "import 'trebol-paint"), null);
    for (const [i, p] of PAINTED.entries()) {
      const got = draw(p);
      assert.equal(got.error, null, p);
      assert.equal(show(got.kids), expected[i], p);
    }
  });

  test('a second import in the same program installs it once and gives the same module', async () => {
    let installs = 0;
    // a new copy of the module whose install counts its calls
    const counted = async (href: string) => {
      const ns = await import(href) as { install: (h: unknown) => unknown };
      return { install: (h: unknown) => { installs++; return ns.install(h); } };
    };
    assert.equal(await run(dir, "a: import 'trebol-paint b: import 'trebol-paint if not same? a b [do make error! \"two modules\"]", counted), null);
    assert.equal(installs, 1);
  });

  test('the package is found going up from the file that imports it', async () => {
    const deep = join(dir, 'screens', 'one');
    await mkdir(deep, { recursive: true });
    extendDraw({ name: 'paint' });
    const asked: string[] = [];
    // a new copy of the module, so its install runs again here (a page imports it once)
    assert.equal(await run(deep, "import 'trebol-paint", async href => { asked.push(href); return { ...await import(href) }; }), null);
    assert.deepEqual(asked, [pathToFileURL(join(dir, 'node_modules', 'trebol-paint', 'dist', 'paint.js')).href]);
    assert.equal(draw(PAINTED[3]!).error, null);
  });

  test('install gives no word: the module object is empty', async () => {
    assert.equal(await run(dir, "m: import 'trebol-paint if not empty? words-of m [do make error! mold words-of m]"), null);
  });

  test('a host of another version is refused, by an import error that says so', async () => {
    const failed = await run(dir, "import 'trebol-paint", async href => {
      const ns = await import(href) as { install: (h: unknown) => void };
      // the same module, given a host that says it is version 2
      return { install: () => ns.install({ ...addOnHost, version: 2 }) };
    });
    assert.match(failed ?? '', /install: trebol-paint needs version 1 of the add-on host, and this Trebol gives 2/);
  });
});

describe('trebol build of an app that imports trebol-paint', () => {
  test('copies the package\'s JavaScript next to the page and its package.json inside it', async () => {
    const app = await withPaint();
    try {
      const src = join(app, 'src');
      await mkdir(src);
      await writeFile(join(src, 'app.trb'), "Trebol [title: \"Painted\"]\nimport 'trebol-paint\nview [canvas 10x10 [shadow 0x1 box 0x0 10x10]]\n");
      const built = await buildApp(src, join(app, 'out'));
      const js = join(app, 'out', 'node_modules', 'trebol-paint', 'dist', 'paint.js');
      assert.ok(existsSync(js), 'the package\'s module is next to the page');
      assert.deepEqual(readFileSync(js), readFileSync(join(PAINT, 'dist', 'paint.js')));
      assert.ok(built.copied.includes('node_modules/trebol-paint/dist/paint.js'));
      const page = readFileSync(built.page, 'utf8');
      assert.match(page, /"node_modules\/trebol-paint\/package\.json":"\{/);
      // the source, its tests and its package files stay out
      assert.ok(!existsSync(join(app, 'out', 'node_modules', 'trebol-paint', 'src')));
    } finally {
      await rm(app, { recursive: true, force: true });
    }
  });

  test('a package whose module is not built is an error that says to build it', async () => {
    const app = await mkdtemp(join(tmpdir(), 'trebol-paint-'));
    try {
      const pkg = join(app, 'node_modules', 'trebol-paint');
      await mkdir(pkg, { recursive: true });
      await cp(join(PAINT, 'package.json'), join(pkg, 'package.json'));
      await writeFile(join(app, 'app.trb'), "import 'trebol-paint\n");
      await assert.rejects(buildApp(app, join(app, 'out')), /the package trebol-paint has no dist\/paint\.js, the module its package\.json names: build it first/);
    } finally {
      await rm(app, { recursive: true, force: true });
    }
  });

  test('only the scripts of the folder of the package\'s module go next to the page, not its tools', async () => {
    const app = await mkdtemp(join(tmpdir(), 'trebol-paint-'));
    try {
      const pkg = join(app, 'node_modules', 'trebol-stars');
      await mkdir(join(pkg, 'dist', 'parts'), { recursive: true });
      await mkdir(join(pkg, 'bin'));
      await writeFile(join(pkg, 'package.json'), '{"name": "trebol-stars", "type": "module", "trebol": "dist/stars.js"}');
      await writeFile(join(pkg, 'dist', 'stars.js'), 'export * from "./parts/sky.js";\n');
      await writeFile(join(pkg, 'dist', 'parts', 'sky.js'), 'export const sky = 1;\n');
      await writeFile(join(pkg, 'bin', 'make.js'), 'export const make = 1;\n');
      await writeFile(join(pkg, 'build.mjs'), 'export const b = 1;\n');
      await writeFile(join(app, 'app.trb'), "import 'trebol-stars\n");
      const built = await buildApp(app, join(app, 'out'));
      assert.deepEqual(built.copied.filter(f => f.startsWith('node_modules/')).sort(),
        ['node_modules/trebol-stars/dist/parts/sky.js', 'node_modules/trebol-stars/dist/stars.js']);
    } finally {
      await rm(app, { recursive: true, force: true });
    }
  });

  test('a package of Trebol code brings the folder of a module its .trb imports by file, not its tools', async () => {
    const app = await mkdtemp(join(tmpdir(), 'trebol-paint-'));
    try {
      const pkg = join(app, 'node_modules', 'trebol-net');
      await mkdir(join(pkg, 'dist', 'parts'), { recursive: true });
      await mkdir(join(pkg, 'bin'));
      await writeFile(join(pkg, 'package.json'), '{"name": "trebol-net", "type": "module", "trebol": "net.trb"}');
      await writeFile(join(pkg, 'net.trb'), 'Trebol []\nimport %dist/net.js\n');
      await writeFile(join(pkg, 'dist', 'net.js'), 'export * from "./parts/sky.js";\n');
      await writeFile(join(pkg, 'dist', 'parts', 'sky.js'), 'export const sky = 1;\n');
      await writeFile(join(pkg, 'bin', 'make.js'), 'export const make = 1;\n');
      await writeFile(join(pkg, 'build.mjs'), 'export const b = 1;\n');
      await writeFile(join(app, 'app.trb'), "import 'trebol-net\n");
      const built = await buildApp(app, join(app, 'out'));
      assert.deepEqual(built.copied.filter(f => f.startsWith('node_modules/')).sort(),
        ['node_modules/trebol-net/dist/net.js', 'node_modules/trebol-net/dist/parts/sky.js']);
      await writeFile(join(pkg, 'net.trb'), 'Trebol []\nimport %../../real.js\n');
      await assert.rejects(buildApp(app, join(app, 'out2')), /the package trebol-net imports \.\.\/\.\.\/real\.js in net\.trb, which is not a file of the package/);
    } finally {
      await rm(app, { recursive: true, force: true });
    }
  });

  test('a module named in a comment or a text of a package\'s .trb is not imported; one inside a block is', async () => {
    const app = await mkdtemp(join(tmpdir(), 'trebol-paint-'));
    try {
      const pkg = join(app, 'node_modules', 'trebol-net');
      await mkdir(join(pkg, 'dist'), { recursive: true });
      await mkdir(join(pkg, 'bin'));
      await writeFile(join(pkg, 'package.json'), '{"name": "trebol-net", "type": "module", "trebol": "net.trb"}');
      await writeFile(join(pkg, 'net.trb'), [
        'Trebol []',
        '; import %bin/make.js was the old way',
        'note: "import %bin/old.js"',
        'help: {to build: import %bin/tool.js}',
        "if true [import %\"dist/net.js\"]",
      ].join('\n'));
      await writeFile(join(pkg, 'dist', 'net.js'), 'export const net = 1;\n');
      await writeFile(join(pkg, 'bin', 'make.js'), 'export const make = 1;\n');
      await writeFile(join(app, 'app.trb'), "import 'trebol-net\n");
      const built = await buildApp(app, join(app, 'out'));
      assert.deepEqual(built.copied.filter(f => f.startsWith('node_modules/')).sort(), ['node_modules/trebol-net/dist/net.js']);
    } finally {
      await rm(app, { recursive: true, force: true });
    }
  });

  test('a package whose module is a link, or outside the package, is an error that says so', async () => {
    const app = await mkdtemp(join(tmpdir(), 'trebol-paint-'));
    try {
      const pkg = join(app, 'node_modules', 'trebol-stars');
      await mkdir(join(pkg, 'dist'), { recursive: true });
      await writeFile(join(app, 'real.js'), 'export const x = 1;\n');
      await symlink(join(app, 'real.js'), join(pkg, 'dist', 'stars.js'));
      await writeFile(join(pkg, 'package.json'), '{"name": "trebol-stars", "type": "module", "trebol": "dist/stars.js"}');
      await writeFile(join(app, 'app.trb'), "import 'trebol-stars\n");
      await assert.rejects(buildApp(app, join(app, 'out')), /the package trebol-stars names dist\/stars\.js as its module, which is not a file of the package/);
      await writeFile(join(pkg, 'package.json'), '{"name": "trebol-stars", "type": "module", "trebol": "../../real.js"}');
      await assert.rejects(buildApp(app, join(app, 'out')), /the package trebol-stars names \.\.\/\.\.\/real\.js as its module, which is not a file of the package/);
    } finally {
      await rm(app, { recursive: true, force: true });
    }
  });

  test('a package of Trebol code gets no JavaScript copied', async () => {
    const app = await mkdtemp(join(tmpdir(), 'trebol-paint-'));
    try {
      const pkg = join(app, 'node_modules', 'trebol-words');
      await mkdir(pkg, { recursive: true });
      await writeFile(join(pkg, 'package.json'), '{"name": "trebol-words", "trebol": "words.trb"}');
      await writeFile(join(pkg, 'words.trb'), 'Trebol []\nhello: "hi"\n');
      await writeFile(join(pkg, 'tool.js'), 'export const x = 1;\n');
      await writeFile(join(app, 'app.trb'), "import 'trebol-words\n");
      const built = await buildApp(app, join(app, 'out'));
      assert.ok(!existsSync(join(app, 'out', 'node_modules', 'trebol-words', 'tool.js')));
      assert.ok(built.sources.includes('node_modules/trebol-words/words.trb'));
    } finally {
      await rm(app, { recursive: true, force: true });
    }
  });
});

describe('the built add-on', () => {
  test('takes nothing of Trebol in: its only inputs are its own source files', async () => {
    const bytes = await buildAddOn('paint');
    assert.ok(bytes > 0);
    const js = readFileSync(join(PAINT, 'dist', 'paint.js'), 'utf8');
    // words only Trebol's own draw and core spell, which a copy of them would carry
    assert.doesNotMatch(js, /unknown command|frame-stack|strictEqual/);
  });
});
