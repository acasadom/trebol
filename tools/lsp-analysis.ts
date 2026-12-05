// What the language server knows about one file of Trebol: where its words are defined and where they are
// used, read from `load` and `loadSpans` without running anything. Positions are 0-based lines and columns
// in UTF-16 units, as the protocol counts them.

import { K, load, loadSpans, LoadError, spell, mold, text, type Cell, type BlockCell, type Series } from '../src/core/index.ts';

export interface Place {
  readonly line: number;
  readonly col: number;
  /** In UTF-16 units. */
  readonly length: number;
}

export type DefKind = 'function' | 'variable' | 'parameter';

export interface Def extends Place {
  readonly name: string;
  readonly kind: DefKind;
  /** The function a parameter or a local word belongs to, or '' for the file's own words. */
  readonly owner: string;
  /** For a function: its spec as written, and the first string of it. */
  readonly spec?: string;
  readonly doc?: string;
}

export interface Ref extends Place {
  readonly name: string;
  readonly owner: string;
}

export interface Analysis {
  /** Set when the text does not load; the other lists are then empty. */
  readonly error: { readonly line: number; readonly col: number; readonly message: string } | null;
  readonly defs: Def[];
  readonly refs: Ref[];
  /** The files named by `import %file`, as written. */
  readonly imports: string[];
}

const MAKERS = new Set(['func', 'function', 'does', 'has', 'closure']);

/** Splits the text into lines of code points, to turn the lexer's 1-based indexes into line and column. */
function lineTable(src: string): { starts: number[]; lines: string[][] } {
  const points = [...src];
  const starts = [0];
  const lines: string[][] = [[]];
  points.forEach((c, i) => {
    if (c === '\n') {
      starts.push(i + 1);
      lines.push([]);
    } else {
      lines[lines.length - 1]!.push(c);
    }
  });
  return { starts, lines };
}

export function analyze(src: string): Analysis {
  const empty = (line: number, col: number, message: string): Analysis => ({ error: { line, col, message }, defs: [], refs: [], imports: [] });
  let code: BlockCell;
  let spans: BlockCell;
  try {
    code = load(src);
    spans = loadSpans(src);
  } catch (e) {
    if (e instanceof LoadError) return empty(e.line - 1, Math.max(0, e.col - 1), e.message.replace(/^\d+:\d+: /, ''));
    throw e;
  }
  const { starts, lines } = lineTable(src);
  const defs: Def[] = [];
  const refs: Ref[] = [];
  const imports: string[] = [];

  const placeOf = (span: Cell | undefined): Place | null => {
    if (span === undefined || span.t !== K.Pair) return null;
    const at = span.x - 1;
    let line = starts.length - 1;
    while (starts[line]! > at) line--;
    const col = at - starts[line]!;
    const row = lines[line]!;
    const utf16 = (from: number, to: number): number => row.slice(from, to).join('').length;
    return { line, col: utf16(0, col), length: utf16(col, col + span.y) };
  };

  /** The spans of a series: for a block value the first is its own and the rest are its values'. */
  const walk = (data: readonly Cell[], sp: readonly Cell[], owner: string): void => {
    for (let i = 0; i < data.length; i++) {
      const c = data[i]!;
      const s = sp[i];
      if (c.t === K.SetWord) {
        const at = placeOf(s);
        // the name without its colon
        const p = at === null ? null : { ...at, length: at.length - 1 };
        const next = data[i + 1];
        const maker = next !== undefined && next.t === K.Word && MAKERS.has(spell(next.sym));
        const specAt = maker && next.t === K.Word && spell(next.sym) !== 'does' ? data[i + 1 + 1] : undefined;
        if (p !== null) {
          const name = spell(c.sym);
          if (specAt !== undefined && specAt.t === K.Block) {
            const doc = specAt.s.data.find(v => v.t === K.String);
            defs.push({ ...p, name, kind: 'function', owner, spec: mold(specAt), ...(doc !== undefined && doc.t === K.String ? { doc: text(doc) } : {}) });
          } else {
            defs.push({ ...p, name, kind: 'variable', owner });
          }
        }
      } else if (c.t === K.Word || c.t === K.GetWord) {
        const p = placeOf(s);
        if (p !== null) refs.push({ ...p, name: spell(c.sym), owner });
        if (c.t === K.Word && spell(c.sym) === 'import') {
          const f = data[i + 1];
          if (f !== undefined && f.t === K.File) imports.push(mold(f).replace(/^%/, ''));
        }
      }
      if ((c.t === K.Block || c.t === K.Paren) && s !== undefined && s.t === K.Block) {
        const own = defOwner(data, i, owner);
        if (own.params) {
          paramDefs(c.s, s.s.data.slice(1), own.name);
          continue;
        }
        walk(c.s.data, s.s.data.slice(1), own.name);
      }
    }
  };

  /** A block that is the body of a function belongs to it; its spec block holds the function's parameters. */
  const defOwner = (data: readonly Cell[], i: number, owner: string): { name: string; params: boolean } => {
    const before = data[i - 1];
    const before2 = data[i - 2];
    const before3 = data[i - 3];
    // name: func [spec] [body]   (i is the body)
    if (before !== undefined && before.t === K.Block && before2 !== undefined && before2.t === K.Word && MAKERS.has(spell(before2.sym))
      && before3 !== undefined && before3.t === K.SetWord) return { name: spell(before3.sym), params: false };
    // name: func [spec]   (i is the spec)
    if (before !== undefined && before.t === K.Word && MAKERS.has(spell(before.sym)) && before2 !== undefined && before2.t === K.SetWord) {
      return { name: spell(before2.sym), params: spell(before.sym) !== 'does' };
    }
    return { name: owner, params: false };
  };

  const paramDefs = (spec: Series<Cell>, sp: readonly Cell[], owner: string): void => {
    spec.data.forEach((c, i) => {
      if (c.t !== K.Word) return;
      const p = placeOf(sp[i]);
      if (p !== null) defs.push({ ...p, name: spell(c.sym), kind: 'parameter', owner });
    });
  };

  walk(code.s.data, spans.s.data, '');
  return { error: null, defs, refs, imports };
}

/** The word under a position: a definition or a use. */
export function wordAt(a: Analysis, line: number, col: number): { name: string; owner: string } | null {
  const hit = (p: Place): boolean => p.line === line && col >= p.col && col <= p.col + p.length;
  const d = a.defs.find(hit);
  if (d !== undefined) return { name: d.name, owner: d.owner };
  const r = a.refs.find(hit);
  return r === undefined ? null : { name: r.name, owner: r.owner };
}

/** Where a word is defined for a use inside `owner`: its parameters and words first, then the file's. */
export function definitionOf(a: Analysis, name: string, owner: string): Def | null {
  const mine = a.defs.find(d => d.name === name && d.owner === owner && owner !== '');
  return mine ?? a.defs.find(d => d.name === name && d.owner === '') ?? null;
}
