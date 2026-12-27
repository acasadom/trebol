// Subresource Integrity for the script tag that loads Trebol from a CDN.
//
//   node tools/sri.ts            writes the exact version and the hash of this checkout's build into the docs
//   node tools/sri.ts --check    fails if the docs do not hold the version and the hash of this checkout's build
//
// A page that pins `trebol@0.12.0` and gives the hash of its `trebol.js` is refused by the browser if the CDN
// or the package serve anything else. The bump PR runs it, and the release workflow checks it before the
// version is staged: the build is the same on every machine, so the hash is known before the release.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runtimeJs } from './build.ts';

const ROOT = join(import.meta.dirname, '..');

/** The pages that hold the tag. */
export const PAGES = ['README.md', 'docs/ui/01-first-screen.md'];

/** The tag that loads Trebol from jsDelivr, with a version and, if it is there, its integrity. */
const TAG = /<script type="module" src="https:\/\/cdn\.jsdelivr\.net\/npm\/trebol@[^/"]+\/dist\/trebol\.js"(?: integrity="[^"]*" crossorigin="anonymous")?><\/script>/g;

export const integrity = (js: string): string => 'sha384-' + createHash('sha384').update(js, 'utf8').digest('base64');

/** The tag for one version of the package. */
export const tagFor = (version: string, hash: string): string =>
  `<script type="module" src="https://cdn.jsdelivr.net/npm/trebol@${version}/dist/trebol.js" integrity="${hash}" crossorigin="anonymous"></script>`;

/** The jsDelivr address of an add-on package of addons/ (trebol-paint), which goes out with Trebol's version. */
const ADDON = /(https:\/\/cdn\.jsdelivr\.net\/npm\/trebol-[a-z0-9-]+@)[^/"'\s]+\//g;

/** The page with every such tag for this version and hash, and every add-on address for this version. */
export const pin = (page: string, version: string, hash: string): string =>
  page.replace(TAG, tagFor(version, hash)).replace(ADDON, `$1${version}/`);

/** How many tags a page holds. */
export const tagsIn = (page: string): number => page.match(TAG)?.length ?? 0;

if (process.argv[1] !== undefined && import.meta.filename === process.argv[1]) {
  const version = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
  const hash = integrity(await runtimeJs());
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const name of PAGES) {
    const file = join(ROOT, name);
    const page = readFileSync(file, 'utf8');
    if (tagsIn(page) === 0) { console.error(`${name}: no script tag of Trebol found`); stale++; continue; }
    const next = pin(page, version, hash);
    if (next === page) continue;
    if (check) { console.error(`${name}: does not hold trebol@${version} with ${hash}; run npm run sri`); stale++; }
    else writeFileSync(file, next);
  }
  if (check && stale === 0) console.log(`trebol@${version} ${hash}: the docs are in step with the build`);
  process.exitCode = stale === 0 ? 0 : 1;
}
