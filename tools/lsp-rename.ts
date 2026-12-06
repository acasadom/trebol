// What stops a rename: the new name is a word the project already uses, so the rename would merge two words
// into one or make a use mean something else.

import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameWord, type Analysis } from './lsp-analysis.ts';
import { findDef, type Files, type Found, type Where } from './lsp-refs.ts';

/** The scopes a word of `owner` is looked up in, nearest first: the function, the ones around it, the file. */
const chainOf = (a: Analysis, owner: string): string[] => {
  const chain: string[] = [];
  for (let o = owner, hops = 0; o !== '' && hops < 100; o = a.inside[o] ?? '', hops++) chain.push(o);
  chain.push('');
  return chain;
};

const named = (uri: string): string => basename(fileURLToPath(uri));

/** Why `newName` cannot replace the name of `target` at `places`, or null when it can. Another function's
 * parameter of that name is no clash; a use of a word of the library of that name is, because the renamed
 * word would take it over. */
export async function renameClash(files: Files, name: string, target: Found, places: Where[], newName: string, inLibrary: boolean): Promise<string | null> {
  const scope = target.def.owner;
  // the files the new word is seen in: where it is used, and, for a word of the file's own, every file that sees it
  const seen = new Map<string, Analysis>();
  for (const w of places) {
    const b = await files.analysisOf(w.uri);
    if (b !== null) seen.set(w.uri, b);
  }
  if (scope === '') {
    for (const file of await files.all()) {
      if (seen.has(file)) continue;
      const b = await files.analysisOf(file);
      const f = b === null ? null : await findDef(files, file, b, name, '');
      if (b !== null && f !== null && f.uri === target.uri && f.def.line === target.def.line && f.def.col === target.def.col) seen.set(file, b);
    }
  }
  for (const [file, b] of seen) {
    const there = b.defs.find(d => sameWord(d.name, newName) && d.owner === scope);
    if (there !== undefined) return `"${newName}" is already defined in ${named(file)}.`;
    for (const r of b.refs) {
      if (!sameWord(r.name, newName)) continue;
      const chain = chainOf(b, r.owner);
      // a use inside another function that has its own word of this name does not change
      if (scope !== '' && !chain.includes(scope)) continue;
      const z = await findDef(files, file, b, r.name, r.owner);
      if (z === null) {
        if (inLibrary && r.code) return `"${newName}" is a word of the library that ${named(file)} uses.`;
        continue;
      }
      const local = z.uri === file && z.def.owner !== '' && chain.indexOf(z.def.owner) < chain.indexOf(scope);
      if (!local) return `"${newName}" is already used in ${named(file)}.`;
    }
  }
  return null;
}
