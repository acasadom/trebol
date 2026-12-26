// The notes of one version, taken from docs/releases.md, the page that keeps every version's notes.
//
//   node tools/release-notes.ts [x.y.z]          prints that version's notes as its GitHub release body
//   node tools/release-notes.ts --check [x.y.z]  fails if the page has no notes for that version
//
// With no version it takes package.json's. The bump PR writes the new section at the top of the page; the
// release workflow checks it before the version is staged, and `gh release create` takes its body from here.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

/** The page that holds the notes. */
export const PAGE = 'docs/releases.md';

/** The lines of one version's section, without its heading and its release date, or null if the page has none. */
export const section = (page: string, version: string): string[] | null => {
  const lines = page.split('\n');
  let start = -1;
  let fence = false;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('```')) fence = !fence;
    if (fence || !line.startsWith('## ')) continue;
    if (start >= 0) { end = i; break; }
    if (line === `## ${version}`) start = i + 1;
  }
  if (start < 0) return null;
  const body = lines.slice(start, end);
  while (body.length > 0 && (body[0] === '' || /^Released \d{4}-\d{2}-\d{2}\.$/.test(body[0]!))) body.shift();
  while (body.length > 0 && body[body.length - 1] === '') body.pop();
  return body;
};

/** A version's notes as its GitHub release body: its own title, and every heading one level up. */
export const releaseBody = (page: string, version: string): string | null => {
  const body = section(page, version);
  if (body === null) return null;
  let fence = false;
  const lifted = body.map(line => {
    if (line.startsWith('```')) fence = !fence;
    return !fence && /^#{3,6} /.test(line) ? line.slice(1) : line;
  });
  return [`# Trebol ${version}`, '', ...lifted].join('\n') + '\n';
};

if (process.argv[1] !== undefined && import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const version = args.find(a => a !== '--check')
    ?? (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
  const body = releaseBody(readFileSync(join(ROOT, PAGE), 'utf8'), version);
  if (body === null || body.trim() === `# Trebol ${version}`) {
    console.error(`${PAGE} has no notes for ${version}: the bump PR adds a "## ${version}" section at the top.`);
    process.exit(1);
  }
  if (check) console.log(`${PAGE} has the notes for ${version}.`);
  else process.stdout.write(body);
}
