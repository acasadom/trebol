// Builds the add-on packages of addons/ into plain JavaScript, each one module with nothing of Trebol inside:
//
//   node tools/build-addons.ts [name ...]          (default: every one)
//
// addons/<name>/src/<name>.ts becomes addons/<name>/dist/<name>.js, the file its package.json names as
// "trebol". An add-on reaches Trebol only through the host its install is given (docs/guides/addons.md), so
// what it imports from Trebol is types alone; the build refuses one that would take Trebol's own code in.

import { build } from 'esbuild';
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ADDONS = join(import.meta.dirname, '..', 'addons');

/** Builds one add-on; its bytes. */
export async function buildAddOn(name: string): Promise<number> {
  const dir = join(ADDONS, name);
  const entry = join(dir, 'src', `${name}.ts`);
  if (!existsSync(entry)) throw new Error(`no add-on ${name}: no ${relative(process.cwd(), entry)}`);
  const out = join(dir, 'dist', `${name}.js`);
  const r = await build({
    entryPoints: [entry], outfile: out, bundle: true, format: 'esm', target: 'es2022', minify: true,
    legalComments: 'none', logLevel: 'warning', metafile: true,
  });
  const outside = Object.keys(r.metafile.inputs).filter(f => !join(process.cwd(), f).startsWith(join(dir, 'src') + sep));
  if (outside.length > 0) throw new Error(`the add-on ${name} takes in code that is not its own: ${outside.join(', ')}`);
  return r.metafile.outputs[relative(process.cwd(), out).split(sep).join('/')]?.bytes ?? 0;
}

/** The add-ons in addons/. */
export function addOns(): string[] {
  return readdirSync(ADDONS, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort();
}

if (process.argv[1] !== undefined && import.meta.filename === process.argv[1]) {
  const names = process.argv.length > 2 ? process.argv.slice(2) : addOns();
  for (const n of names) console.log(`addons/${n}/dist/${n}.js: ${await buildAddOn(n)} bytes`);
}
