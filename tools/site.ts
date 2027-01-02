// Copies Trebol's browser runtime into a static site, as plain JavaScript:
//
//   node tools/site.ts out/_trebol
//
// src/core, src/host and src/ui land under the folder with their types
// stripped, every .ts renamed to .js and every relative import of a .ts file
// pointed at the .js one, so any static server can serve them (a .ts file is
// not served as JavaScript). The documentation's live examples load
// _trebol/host/browser.js this way, and _trebol/workshop.js, the pretend server
// of the UI tutorial (docs/_servers/workshop.ts), which answers their requests to /api/.
//
// In _live/node_modules/ next to the folder go the add-on packages of addons/ (built: `npm run addons`), each
// its package.json and dist/, so a live example's `import 'trebol-paint` finds it in its page's own folder,
// the first place `import` looks.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { replaceDir } from './replace-dir.ts';

const SRC = join(import.meta.dirname, '..', 'src');
const PARTS = ['core', 'host', 'ui'];
const ADDONS = join(import.meta.dirname, '..', 'addons');
const WORKSHOP = join(import.meta.dirname, '..', 'docs', '_servers', 'workshop.ts');

/** A module's JavaScript: types stripped, relative `.ts` imports made `.js`. */
export function toJs(ts: string): string {
  return stripTypeScriptTypes(ts, { mode: 'strip' })
    .replace(/((?:from|import)\s*\(?\s*['"])(\.\.?\/[^'"]*)\.ts(['"])/g, '$1$2.js$3');
}

function copy(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    const path = join(from, e.name);
    if (e.isDirectory()) copy(path, join(to, e.name));
    else if (e.name.endsWith('.ts')) writeFileSync(join(to, e.name.slice(0, -3) + '.js'), toJs(readFileSync(path, 'utf8')));
    else cpSync(path, join(to, e.name));
  }
}

/** Writes the runtime into `out`, replacing what was there. */
export function writeRuntime(out: string): void {
  replaceDir(out);
  for (const part of PARTS) copy(join(SRC, part), join(out, part));
  writeFileSync(join(out, 'workshop.js'), toJs(readFileSync(WORKSHOP, 'utf8')));
}

/** Writes each add-on package of addons/ into `modules` (a node_modules folder), as npm would install it. */
export function writeAddOns(modules: string): void {
  for (const e of readdirSync(ADDONS, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const dir = join(ADDONS, e.name);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; trebol: string };
    if (!existsSync(join(dir, pkg.trebol))) throw new Error(`no ${pkg.trebol} in addons/${e.name}: run npm run addons first`);
    const to = join(modules, pkg.name);
    mkdirSync(to, { recursive: true });
    cpSync(join(dir, 'package.json'), join(to, 'package.json'));
    cpSync(join(dir, 'dist'), join(to, 'dist'), { recursive: true });
    // a package of Trebol code (trebol-graph) has its .trb next to its dist/
    if (!pkg.trebol.startsWith('dist/')) cpSync(join(dir, pkg.trebol), join(to, pkg.trebol));
  }
}

if (process.argv[1] !== undefined && import.meta.filename === process.argv[1]) {
  const out = process.argv[2];
  if (out === undefined) {
    console.error('usage: node tools/site.ts <folder>');
    process.exit(1);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeRuntime(out);
  writeAddOns(join(dirname(out), '_live', 'node_modules'));
}
