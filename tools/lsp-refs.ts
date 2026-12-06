// Where a word of a file is defined and where it is used, across the files that import each other: the
// answers of "find all references" and "rename". The session gives the files (open ones, or read from disk).

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { analyze, wordAt, definitionOf, sameWord, type Analysis, type Def, type Place } from './lsp-analysis.ts';

export interface Files {
  /** The analysis of a file: the open text, or what is on disk. */
  analysisOf(uri: string): Promise<Analysis | null>;
  /** Every file of the project: the open ones and the `.trb` files under the workspace folders. */
  all(): Promise<string[]>;
  /** The files that run a file with `do`: found once for every file of the project, not once per word asked about. */
  runners(uri: string): Promise<string[]>;
}

export interface Found {
  readonly uri: string;
  readonly def: Def;
}

export interface Where extends Place {
  readonly uri: string;
}

/** The file an `import %file` names, as a uri. */
/** The file a path names from a file. A document that is not on disk (an unsaved one) has no folder: what it names is
 * a place no file lives at, so nothing is found there. */
export const importUri = (from: string, rel: string): string =>
  from.startsWith('file:') ? pathToFileURL(resolve(dirname(fileURLToPath(from)), rel)).href : `${from}#${rel}`;

/** The definition a word means in a file: its own, or one in the files it imports (and theirs). A file that
 * runs another with `do` shares its words with it, so the words of each are the other's too. */
export async function findDef(files: Files, uri: string, a: Analysis, name: string, owner: string, seen = new Set<string>(), imported = false): Promise<Found | null> {
  const own = definitionOf(a, name, owner);
  // what an import brings is what the file exports; the rest of its words stay in it
  if (own !== null && (!imported || (own.owner === '' && a.exports.some(e => sameWord(e, name))))) return { uri, def: own };
  seen.add(uri);
  for (const rel of a.imports) {
    const target = importUri(uri, rel);
    if (seen.has(target)) continue;
    const there = await files.analysisOf(target);
    const d = there === null ? null : await findDef(files, target, there, name, '', seen, true);
    if (d !== null) return d;
  }
  for (const rel of a.runs) {
    const target = importUri(uri, rel);
    if (seen.has(target)) continue;
    const there = await files.analysisOf(target);
    const d = there === null ? null : await findDef(files, target, there, name, '', seen);
    if (d !== null) return d;
  }
  // a screen test sees the words of the app it tests
  if (uri.endsWith('.test.trb') && a.app !== '') {
    const target = a.app === null ? uri.replace(/\.test\.trb$/, '.trb') : importUri(uri, a.app);
    const there = seen.has(target) ? null : await files.analysisOf(target);
    const d = there === null ? null : await findDef(files, target, there, name, '', seen);
    if (d !== null) return d;
  }
  // the files that run this one
  for (const file of await files.runners(uri)) {
    if (seen.has(file)) continue;
    const parent = await files.analysisOf(file);
    if (parent === null) continue;
    const d = await findDef(files, file, parent, name, '', seen);
    if (d !== null) return d;
  }
  return null;
}

/** What a word of a file means: for the field of a path (`rate` of `m/rate`) the top-level word of the file that `m`
 * holds, when `m: import %file`; otherwise the definition the word names where it stands. */
export async function resolveWord(files: Files, uri: string, a: Analysis, w: { name: string; owner: string; via?: string }): Promise<Found | null> {
  if (w.via === undefined) return findDef(files, uri, a, w.name, w.owner);
  const holder = definitionOf(a, w.via, w.owner);
  if (holder === null || holder.module === undefined) return null;
  const target = importUri(uri, holder.module);
  const there = await files.analysisOf(target);
  const d = there === null ? null : there.defs.find(x => sameWord(x.name, w.name) && x.owner === '');
  return d === undefined || d === null ? null : { uri: target, def: d };
}

const sameDef = (x: Found | null, y: Found | null): boolean =>
  x === null || y === null ? x === y : x.uri === y.uri && x.def.line === y.def.line && x.def.col === y.def.col;

/** Every place that means the word under a position: its definitions and its uses, in every file. A word
 * that is no one's definition is a word of the library: its places are the uses where nothing defines it. */
export async function referencesAt(files: Files, uri: string, a: Analysis, line: number, col: number): Promise<{ name: string; target: Found | null; places: Where[] } | null> {
  const w = wordAt(a, line, col);
  if (w === null) return null;
  const target = await resolveWord(files, uri, a, w);
  const places = new Map<string, Where>();
  for (const file of new Set([uri, ...(await files.all())])) {
    const b = file === uri ? a : await files.analysisOf(file);
    if (b === null) continue;
    const fields = b.fields.map(f => ({ ...f, via: f.head }));
    for (const p of [...b.defs, ...b.refs, ...fields]) {
      if (!sameWord(p.name, w.name)) continue;
      if (!sameDef(await resolveWord(files, file, b, { name: p.name, owner: p.owner, ...('via' in p ? { via: p.via } : {}) }), target)) continue;
      places.set(`${file}:${p.line}:${p.col}`, { uri: file, line: p.line, col: p.col, length: p.length });
    }
  }
  return { name: w.name, target, places: [...places.values()] };
}

/** Can the text be one word? Anything the lexer reads as a single set-word named so. */
export function isWordName(name: string): boolean {
  const a = analyze(`${name}: 0`);
  return a.error === null && a.defs.length === 1 && a.defs[0]!.name === name && a.defs[0]!.length === name.length;
}
