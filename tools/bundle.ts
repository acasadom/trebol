// `trebol build [folder] [--out dir]`: the app as one page to put on any web server.
//
// out/index.html (default: folder/build) has inside it the browser runtime, the Inter font and every
// .trb of the folder and its subfolders (not the *.test.trb, node_modules or the out folder), so
// `import`, `do` and `read` of them ask no server and the page opens even from a file. The images,
// sounds, videos, scripts and data files of the folder are copied next to it with the same paths;
// anything else (the app's backend, package.json, dotfiles) stays out. A package the app imports by
// name (`import 'trebol-es`), found in node_modules as Node finds it, goes in too: its package.json
// and its .trb, under node_modules/<name>/, where the page looks for them; a package's own version of
// another goes under its own node_modules/, as on disk. A package whose module is JavaScript (an add-on, as
// trebol-paint) has its .js and .mjs copied next to the page at that path, as the folder's own .js are: a
// browser imports a script from a server, never from inside the page. So does a package of Trebol code whose
// .trb imports a module of its own by file (trebol-graph's `import %dist/graph.js`): that module's folder goes.
//
// The page has only the fonts its own text needs beyond Latin: Latin and Latin Extended always, the
// Cyrillic, Greek and Vietnamese files only when some .trb has one of their letters. Other letters
// show in the system font.
//
// With --csp the runtime and the fonts go next to the page instead, as trebol.js and fonts/ (every
// font: the browser downloads only those its text needs), so a server whose Content-Security-Policy
// says script-src 'self' and style-src 'self' runs it; such a page needs a web server. The .trb stay
// inside: a <script type="application/json"> is data, which a policy does not block.

import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { K, load, scriptStart, spell, text, type Cell, type StringCell } from '../src/core/index.ts';
import { INTER, interCss, inRange } from '../src/host/fonts.ts';
import { GENERATOR, refusal } from './replace-dir.ts';

/** The files copied next to the page, by extension. */
const ASSETS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico',
  '.mp4', '.webm', '.ogg', '.ogv', '.mp3', '.m4a', '.wav', '.vtt',
  '.js', '.mjs', '.css', '.woff2', '.woff', '.pdf',
  '.json', '.csv', '.xml', '.txt', '.md',
]);

/** Files that are the project's, not the app's. */
const LEFT_OUT = new Set(['index.html', 'package.json', 'package-lock.json']);

/** Tells a page made here, so a second build may replace its folder. */
const MARK = GENERATOR;

/** The fonts every page has: Latin and Latin Extended. */
const ALWAYS = new Set(['inter-latin.woff2', 'inter-latin-ext.woff2']);

export interface Built {
  page: string;
  /** Size of index.html in bytes. */
  size: number;
  /** The .trb files inside the page, by path from it; those of packages under node_modules/. */
  sources: string[];
  /** The files copied next to it. */
  copied: string[];
  /** With --csp, the runtime and fonts written next to it. */
  split: string[];
}

export interface BuildOptions {
  /** The runtime and fonts as files next to the page, for a strict Content-Security-Policy. */
  csp?: boolean;
}

/** The files of the folder, by path from it with / between names, leaving out dotfiles, node_modules and `skip`. */
async function filesOf(root: string, skip: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.name.startsWith('.') || e.name === 'node_modules' || path === skip) continue;
      if (e.isDirectory()) await walk(path);
      else if (e.isFile()) out.push(relative(root, path).split(sep).join('/'));
    }
  };
  await walk(root);
  return out.sort();
}

/**
 * What a source imports, at any depth, as loaded (so not what a comment or a text says): packages by name, the
 * lit-word after `import`, and JavaScript modules by file, the .js or .mjs file after it.
 */
function importsIn(src: string): { packages: string[]; scripts: string[] } {
  const out = { packages: [] as string[], scripts: [] as string[] };
  let code;
  try {
    code = load(src);
  } catch {
    return out;
  }
  const walk = (cells: readonly Cell[]): void => {
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      const next = cells[i + 1];
      if (c.t === K.Word && spell(c.sym).toLowerCase() === 'import' && next !== undefined) {
        if (next.t === K.LitWord) out.packages.push(spell(next.sym));
        else if (next.t === K.File && /\.m?js$/i.test(text(next as StringCell))) out.scripts.push(text(next as StringCell));
      } else if (c.t === K.Block || c.t === K.Paren) walk(c.s.data.slice(c.i));
    }
  };
  walk(code.s.data.slice(code.i));
  return out;
}

/** The packages a source imports by name. */
const packagesIn = (src: string): string[] => importsIn(src).packages;

/** The folder of a package: node_modules/<name> in `from` or the nearest folder above it that has one. */
function packageDir(from: string, name: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const at = join(dir, 'node_modules', name);
    if (existsSync(join(at, 'package.json'))) return at;
    if (dirname(dir) === dir) throw new Error(`the app imports the package ${name}, which is not in node_modules`);
  }
}

/**
 * The texts of every package the sources import, and of those these import, by path from the page. Each
 * package goes where the page's own lookup finds it, going up from the importer as on disk, so a package that
 * keeps its own version of another in its node_modules gets that one, not the version the app has.
 */
async function packagesOf(root: string, texts: Record<string, string>): Promise<{ texts: Record<string, string>; scripts: Array<{ from: string; to: string }> }> {
  const out: Record<string, string> = {};
  const scripts: Array<{ from: string; to: string }> = [];
  // the folder on disk of each package taken, by its path in the page
  const placed = new Map<string, string>();
  const todo = Object.values(texts).flatMap(src => packagesIn(src).map(name => ({ name, from: root, at: '' })));
  while (todo.length > 0) {
    const { name, from, at } = todo.shift()!;
    const dir = packageDir(from, name);
    // as many folders up from the importer as on disk, but never above the page
    const up = relative(from, resolve(dir, '..', '..')).split(sep).filter(s => s === '..').length;
    let base = at.split('/').filter(s => s !== '');
    base = base.slice(0, Math.max(0, base.length - up));
    const path = [...base, 'node_modules', name].join('/');
    const was = placed.get(path);
    if (was === dir) continue;
    if (was !== undefined) throw new Error(`two versions of the package ${name} would go in ${path}: ${was} and ${dir}`);
    placed.set(path, dir);
    const json = await readFile(join(dir, 'package.json'), 'utf8');
    out[`${path}/package.json`] = json;
    const main = mainOf(json);
    const js = main !== null && /\.m?js$/i.test(main);
    if (js && !existsSync(join(dir, main))) {
      throw new Error(`the package ${name} has no ${main}, the module its package.json names: build it first`);
    }
    const files = await filesOf(dir, '');
    // a JavaScript module brings the scripts of its own folder (its chunks), not the package's tools; the module
    // must be a plain file of the package, as filesOf takes no link
    const own = js ? relative(dir, resolve(dir, main)).split(sep).join('/') : '';
    if (js && !files.includes(own)) throw new Error(`the package ${name} names ${main} as its module, which is not a file of the package`);
    const folderOf = (f: string): string => f.includes('/') ? f.slice(0, f.lastIndexOf('/') + 1) : '';
    // the folders whose scripts go: the module's own, and those of the modules its .trb files import by file
    const folders = new Set<string>(js ? [folderOf(own)] : []);
    for (const f of files) {
      if (!f.endsWith('.trb') || f.endsWith('.test.trb')) continue;
      const src = await readFile(join(dir, f), 'utf8');
      out[`${path}/${f}`] = src;
      const imports = importsIn(src);
      for (const n of imports.packages) todo.push({ name: n, from: dir, at: path });
      for (const m of imports.scripts) {
        const to = relative(dir, resolve(dir, folderOf(f), m)).split(sep).join('/');
        if (!files.includes(to)) throw new Error(`the package ${name} imports ${m} in ${f}, which is not a file of the package`);
        folders.add(folderOf(to));
      }
    }
    for (const f of files) {
      if (/\.m?js$/i.test(f) && [...folders].some(d => f.startsWith(d))) scripts.push({ from: join(dir, f), to: `${path}/${f}` });
    }
  }
  return { texts: out, scripts };
}

/** The "trebol" file a package.json names, or null when it names none. */
function mainOf(json: string): string | null {
  try {
    const main = (JSON.parse(json) as { trebol?: unknown }).trebol;
    return typeof main === 'string' ? main : null;
  } catch {
    return null;
  }
}

/** The header's `title:`, `description:` (strings) and `icon:` (a file), as the page's head shows them. */
interface Head { title?: string; description?: string; icon?: string }
function headOf(src: string): Head {
  let header;
  try {
    header = scriptStart(load(src)).header;
  } catch {
    return {}; // the page shows the load error when it runs
  }
  if (header === null) return {};
  const head: Head = {};
  const d = header.s.data;
  for (let i = header.i; i + 1 < d.length; i++) {
    const c = d[i]!;
    const v = d[i + 1]!;
    if (c.t !== K.SetWord) continue;
    const name = spell(c.sym).toLowerCase();
    if ((name === 'title' || name === 'description') && v.t === K.String) head[name] ??= text(v as StringCell);
    if (name === 'icon' && v.t === K.File) head.icon ??= text(v as StringCell);
  }
  return head;
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The title, description and icon of an app's page, from the header of its app.trb (trebol build and trebol dev). */
export function headTags(src: string): string {
  const meta = headOf(src);
  let tags = `<title>${escapeHtml(meta.title ?? 'Trebol')}</title>\n`;
  if (meta.description !== undefined) tags += `<meta name="description" content="${escapeHtml(meta.description)}">\n`;
  if (meta.icon !== undefined) {
    const type = ICON_TYPES[extname(meta.icon).toLowerCase()];
    tags += `<link rel="icon" href="${escapeHtml(meta.icon)}"${type ? ` type="${type}"` : ''}>\n`;
  }
  return tags;
}

/** The type of an icon, by its extension; none when the browser can tell. */
const ICON_TYPES: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

/** JavaScript that can sit inside a <script>: no `</script` or `<!--` in its text (`\x3C` is `<` in a string or a regex). */
export function scriptSafe(js: string): string {
  return js.replace(/<(\/script|!--)/gi, '\\x3C$1');
}

/** The browser runtime: dist/trebol.js next to the built command, or built from src/ in a checkout. */
async function runtime(): Promise<string> {
  const built = join(import.meta.dirname, 'trebol.js');
  if (existsSync(built)) return readFile(built, 'utf8');
  // a path esbuild cannot follow, so the built command does not take esbuild in
  const tools = pathToFileURL(join(import.meta.dirname, 'build.ts')).href;
  const { runtimeJs } = (await import(tools)) as { runtimeJs: () => Promise<string> };
  return runtimeJs();
}

/** Fonts folder of the runtime in use: dist/fonts, or src/host/fonts in a checkout. */
function fontsDir(): string {
  const built = join(import.meta.dirname, 'fonts');
  return existsSync(built) ? built : join(import.meta.dirname, '..', 'src', 'host', 'fonts');
}

/** Builds the app in `folder` into `out`; throws an Error with a message for the user when it cannot. */
export async function buildApp(folder: string, out?: string, options: BuildOptions = {}): Promise<Built> {
  const root = resolve(folder);
  const dest = resolve(out ?? join(root, 'build'));
  if (!existsSync(join(root, 'app.trb'))) throw new Error(`no app.trb in ${folder}`);
  if (dest === root || root.startsWith(dest + sep)) throw new Error('the out folder cannot hold the app');
  const why = refusal(dest);
  if (why !== null) throw new Error(why);

  const files = await filesOf(root, dest);
  const sources = files.filter(f => f.endsWith('.trb') && !f.endsWith('.test.trb'));
  const copied = files.filter(f => ASSETS.has(extname(f).toLowerCase()) && !LEFT_OUT.has(f));
  const clash = options.csp ? copied.find(f => f === 'trebol.js' || f.startsWith('fonts/')) : undefined;
  if (clash !== undefined) throw new Error(`${clash} would take the place of the runtime or its fonts; move it to build with --csp`);
  const texts: Record<string, string> = {};
  for (const f of sources) texts[f] = await readFile(join(root, f), 'utf8');
  const { texts: packages, scripts } = await packagesOf(root, texts);
  Object.assign(texts, packages);

  // the letters of the app choose its fonts
  const used = new Set<number>();
  for (const src of Object.values(texts)) for (const ch of src) if (ch.codePointAt(0)! > 0x24f) used.add(ch.codePointAt(0)!);
  const faces = INTER.filter(f => ALWAYS.has(f.file) || [...used].some(cp => inRange(f.range, cp)));
  const fonts = fontsDir();
  const data = new Map<string, string>();
  for (const f of faces) data.set(f.file, (await readFile(join(fonts, f.file))).toString('base64'));
  const license = (await readFile(join(fonts, 'OFL.txt'), 'utf8')).trim();

  // < as < keeps the JSON from closing its script
  const json = JSON.stringify(texts).replace(/</g, '\\u003c');
  const head = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${MARK}
${headTags(texts['app.trb']!)}`;
  const tail = `<script type="text/trebol" src="app.trb"></script>
</head>
<body></body>
</html>
`;
  const page = options.csp
    ? `${head}<script type="application/json" id="trebol-files">${json}</script>
<script type="module" src="trebol.js"></script>
${tail}`
    : `${head}<!-- The font Inter:
${license.replace(/--/g, '- -')}
-->
<style data-tb-fonts>
${interCss(file => `data:font/woff2;base64,${data.get(file)}`, faces)}
</style>
<script type="application/json" id="trebol-files">${json}</script>
<script type="module">${scriptSafe(await runtime())}</script>
${tail}`;

  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  await writeFile(join(dest, 'index.html'), page);
  const split: string[] = [];
  if (options.csp) {
    await writeFile(join(dest, 'trebol.js'), await runtime());
    await mkdir(join(dest, 'fonts'));
    for (const f of [...INTER.map(i => i.file), 'OFL.txt']) await cp(join(fonts, f), join(dest, 'fonts', f));
    split.push('trebol.js', 'fonts/');
  }
  for (const f of copied) {
    await mkdir(dirname(join(dest, f)), { recursive: true });
    await cp(join(root, f), join(dest, f));
  }
  for (const s of scripts) {
    await mkdir(dirname(join(dest, s.to)), { recursive: true });
    await cp(s.from, join(dest, s.to));
  }
  return {
    page: join(dest, 'index.html'), size: (await stat(join(dest, 'index.html'))).size,
    sources: [...sources, ...Object.keys(packages).filter(f => f.endsWith('.trb'))], copied: [...copied, ...scripts.map(s => s.to)], split,
  };
}
