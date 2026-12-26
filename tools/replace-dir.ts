// Empties the folder a tool writes into, but never one whose loss would take the work with it: the root of
// the disk, the home folder, the current folder, the repository, or any folder that holds one of them.

import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, parse, relative, resolve, sep } from 'node:path';

const REPO = resolve(import.meta.dirname, '..');

/** Why `out` must not be emptied, or null when it may. */
export function refusal(out: string): string | null {
  const dir = resolve(out);
  for (const k of [parse(dir).root, homedir(), process.cwd(), REPO].map(p => resolve(p))) {
    const r = relative(dir, k);
    if (r === '' || !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep)) return `will not empty ${dir}: it holds ${k}`;
  }
  return null;
}

/** Removes `out` and all it holds; throws, removing nothing, when `out` holds what must stay. */
export function replaceDir(out: string): void {
  const why = refusal(out);
  if (why !== null) throw new Error(why);
  rmSync(resolve(out), { recursive: true, force: true });
}
