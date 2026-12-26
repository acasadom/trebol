// Empties the folder a tool writes into, but never one whose loss would take the work with it: the root of
// the disk, the home folder, the current folder, the repository, or any folder that holds one of them.
// Paths are compared as they are on disk, after every symbolic link on the way is followed, and only a
// folder a Trebol tool made (a mark file in it, or the page `trebol build` writes) or an empty one is ever emptied.

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

const REPO = resolve(import.meta.dirname, '..');

/** The file that marks a folder as an output this tool made, so it may be emptied again. */
export const MARK = '.trebol-output';

/** The line in the page `trebol build` writes, which marks its folder as its own. */
export const GENERATOR = '<meta name="generator" content="trebol build">';

/** Where a path is on disk: its nearest existing folder with every link followed, plus the part not there yet. */
export function physical(path: string): string {
  let dir = resolve(path);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(dir), ...rest);
    } catch {
      const up = dirname(dir);
      if (up === dir) return join(dir, ...rest);
      rest.unshift(basename(dir));
      dir = up;
    }
  }
}

/** Whether folder `outer` is `inner` or holds it. */
function holds(outer: string, inner: string): boolean {
  const r = relative(outer, inner);
  return r === '' || !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep);
}

/** Why `out` must not be emptied, or null when it may. */
export function refusal(out: string): string | null {
  const dir = physical(out);
  for (const p of [parse(dir).root, homedir(), process.cwd(), REPO]) {
    const k = physical(p);
    if (holds(dir, k)) return `will not empty ${resolve(out)}: it holds ${k}`;
  }
  if (existsSync(dir) && readdirSync(dir).length > 0 && !ours(dir)) {
    return `will not empty ${resolve(out)}: it has files not made by a Trebol tool; give another folder, or remove it by hand once if it is an old output`;
  }
  return null;
}

/** Whether a folder was made by a Trebol tool: it has the mark file, or the page `trebol build` writes. */
function ours(dir: string): boolean {
  if (existsSync(join(dir, MARK))) return true;
  try {
    return readFileSync(join(dir, 'index.html'), 'utf8').includes(GENERATOR);
  } catch {
    return false;
  }
}

/** Empties `out`, leaving the folder with only its mark; throws, removing nothing, when `out` holds what must stay. */
export function replaceDir(out: string): void {
  const why = refusal(out);
  if (why !== null) throw new Error(why);
  const dir = physical(out);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, MARK), 'Made by a Trebol build tool, which empties this folder when it builds again.\n');
}
