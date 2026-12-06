// What the language server knows about one file of Trebol: where its words are defined and where they are
// used, read from `load` and `loadSpans` without running anything. Positions are 0-based lines and columns
// in UTF-16 units, as the protocol counts them.

import { K, isAnyPath, intern, sameSym, load, loadSpans, LoadError, spell, mold, text, type Cell, type BlockCell, type Series } from '../src/core/index.ts';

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
  /** For `m: import %lib.trb`: the file `m` holds, whose words are the fields `m/word`. */
  readonly module?: string;
}

export interface Ref extends Place {
  readonly name: string;
  readonly owner: string;
  /** True when the word sits where the program runs it (top level, a function body, a body of `if`, `foreach`...),
   * not in data or in a dialect block, where a word may mean anything. Only those can be reported as unknown. */
  readonly code: boolean;
}

/** The word after the head of a path: `rate` of `m/rate`, a field of what `m` holds. */
export interface Field extends Place {
  readonly name: string;
  /** The head of the path: `m`. */
  readonly head: string;
  readonly owner: string;
}

export interface Analysis {
  /** Set when the text does not load; the other lists are then empty. */
  readonly error: { readonly line: number; readonly col: number; readonly message: string } | null;
  readonly defs: Def[];
  readonly refs: Ref[];
  readonly fields: Field[];
  /** The files named by `import %file`, as written. */
  readonly imports: string[];
  /** For a function defined inside another one: the one it is inside. A word is looked up in each in turn. */
  readonly inside: Readonly<Record<string, string>>;
  /** The words an `import` of this file brings to the importer: those of `exports:` in the header and those marked with `export`.
   * The other words of the file stay in it (they are only reachable as fields: `m/word`). */
  readonly exports: string[];
  /** The files named by `do %file`: they run in this file's words, so each sees the words of the other. */
  readonly runs: string[];
  /** For a screen test: the file of the app it tests (`app: %file` in its header), '' for none, or null when the
   * header does not say (then it is the file of the same name without `.test`). */
  readonly app: string | null;
  /** Whether the file starts with the `Trebol [...]` header. One without it is data, not a program. */
  readonly program: boolean;
}

const MAKERS = new Set(['func', 'function', 'does', 'has', 'closure']);
/** Words whose block argument is run as code. */
const CONTROL = new Set(['if', 'unless', 'either', 'while', 'until', 'loop', 'repeat', 'forever', 'for', 'foreach', 'forall', 'forskip',
  'remove-each', 'map-each', 'case', 'try', 'catch', 'do', 'else', 'default', 'attempt', 'collect', 'reduce-each']);
/** Words that make the words after them local to the block that follows: `foreach item items [...]`. */
const LOOPS = new Set(['foreach', 'remove-each', 'map-each', 'repeat', 'for', 'forskip']);

/** Splits the text into lines of code points, to turn the lexer's 1-based indexes into line and column. */
function lineTable(src: string): { points: string[]; starts: number[]; lines: string[][] } {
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
  return { points, starts, lines };
}

/** Splits the text of a path at its slashes, but not at those inside a string, a paren or a block: `items/(length? "a/b")/:key`. */
function pathSegments(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: '"' | '}' | null = null;
  let braces = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote === '"') {
      if (ch === '^') i++;
      else if (ch === '"') quote = null;
    } else if (quote === '}') {
      if (ch === '^') i++;
      else if (ch === '{') braces++;
      else if (ch === '}' && --braces === 0) quote = null;
    } else if (ch === '"') quote = '"';
    else if (ch === '<' && /[A-Za-z/!?]/.test(text[i + 1] ?? '')) {
      // a tag, as the lexer reads one: to the > that is not inside a quote of its own
      let q: string | null = null;
      for (i++; i < text.length; i++) {
        const c = text[i]!;
        if (q !== null) {
          if (c === q) q = null;
        } else if (c === '"' || c === "'") q = c;
        else if (c === '>') break;
      }
    } else if (ch === ';') {
      // a comment runs to the end of the line, whatever it holds
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (ch === '{') {
      quote = '}';
      braces = 1;
    } else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === '/' && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out;
}

/** `isCall` says whether a word is a function of the library: a block right after one is its argument (data),
 * not a branch that runs. Without it every block after a word that is not a control word is data too. */
export function analyze(src: string, isCall: (name: string) => boolean = () => false): Analysis {
  const empty = (line: number, col: number, message: string): Analysis => ({ error: { line, col, message }, defs: [], refs: [], fields: [], imports: [], exports: [], runs: [], inside: {}, app: null, program: false });
  let program: BlockCell;
  let spans: BlockCell;
  try {
    program = load(src);
    spans = loadSpans(src);
  } catch (e) {
    if (e instanceof LoadError) return empty(e.line - 1, Math.max(0, e.col - 1), e.message.replace(/^\d+:\d+: /, ''));
    throw e;
  }
  const { points, starts, lines } = lineTable(src);
  const defs: Def[] = [];
  const refs: Ref[] = [];
  const fields: Field[] = [];
  const imports: string[] = [];
  const runs: string[] = [];
  const inside: Record<string, string> = {};

  const rowText: string[] = [];
  const textOf = (line: number): string => (rowText[line] ??= lines[line]!.join(''));
  const placeOf = (span: Cell | undefined): Place | null => {
    if (span === undefined || span.t !== K.Pair) return null;
    return placeAt(span.x - 1, span.y);
  };
  /** The place of `length` code points that start at the code point `at` of the text. */
  const utf16Of: number[][] = [];
  const placeAt = (at: number, length: number): Place => {
    // the last line that starts at or before the place
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= at) lo = mid;
      else hi = mid - 1;
    }
    const line = lo;
    const col = at - starts[line]!;
    const row = lines[line]!;
    // a line without a code point of two UTF-16 units counts the same in both: no need to measure it for each word
    if (textOf(line).length === row.length) return { line, col, length };
    // a line with such a point is measured once: the UTF-16 index of each of its code points
    let up = utf16Of[line];
    if (up === undefined) {
      up = [0];
      for (const c of row) up.push(up[up.length - 1]! + c.length);
      utf16Of[line] = up;
    }
    const to = Math.min(col + length, row.length);
    return { line, col: up[col]!, length: up[to]! - up[col]! };
  };

  /** The spans of a series: for a block value the first is its own and the rest are its values'. */
  const walk = (data: readonly Cell[], sp: readonly Cell[], owner: string, code: boolean): void => {
    for (let i = 0; i < data.length; i++) {
      const c = data[i]!;
      const s = sp[i];
      if (c.t === K.Word && LOOPS.has(spell(c.sym))) loopDefs(data, sp, i, owner);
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
            const f = data[i + 2];
            const module = next !== undefined && next.t === K.Word && spell(next.sym) === 'import' && f !== undefined && f.t === K.File ? text(f) : undefined;
            defs.push({ ...p, name, kind: 'variable', owner, ...(module !== undefined ? { module } : {}) });
          }
        }
      } else if (c.t === K.Word || c.t === K.GetWord) {
        const at = placeOf(s);
        // the name without the colon of `:name`
        const p = at === null || c.t === K.Word ? at : { ...at, col: at.col + 1, length: at.length - 1 };
        // the `Trebol` of the header is not a word of the program
        const header = owner === '' && i === 0 && code && c.t === K.Word && spell(c.sym).toLowerCase() === 'trebol';
        // `export` is read by the module loader, not run
        const keyword = c.t === K.Word && spell(c.sym) === 'export';
        if (p !== null) refs.push({ ...p, name: spell(c.sym), owner, code: code && !header && !keyword });
        if (c.t === K.Word && spell(c.sym) === 'import') {
          const f = data[i + 1];
          if (f !== undefined && f.t === K.File) imports.push(text(f));
        }
        if (c.t === K.Word && spell(c.sym) === 'do') {
          const f = data[i + 1];
          if (f !== undefined && f.t === K.File) runs.push(text(f));
        }
      }
      if (isAnyPath(c.t)) pathRefs(c, s, owner, code);
      if ((c.t === K.Block || c.t === K.Paren) && s !== undefined && s.t === K.Block) {
        const own = defOwner(data, i, owner);
        if (own.params) {
          paramDefs(c.s, s.s.data.slice(1), own.name);
          continue;
        }
        if (own.name !== owner && own.name !== '' && inside[own.name] === undefined) inside[own.name] = owner;
        const runs = c.t === K.Paren || own.body || runsAsCode(data, i);
        walk(c.s.data, s.s.data.slice(1), own.name, code && runs);
      }
    }
  };

  /** The head of a path is a use of a word; its second word is a field of what the head holds. */
  const pathRefs = (c: Cell, s: Cell | undefined, owner: string, code: boolean): void => {
    if (!isAnyPath(c.t) || s === undefined || s.t !== K.Pair) return;
    const at = placeOf(s);
    const head = (c as BlockCell).s.data[0];
    if (at === null || head === undefined || head.t !== K.Word) return;
    const name = spell(head.sym);
    // `:m/x` and `'m/x` start one character later
    const shift = c.t === K.GetPath || c.t === K.LitPath ? 1 : 0;
    const length = name.length;
    refs.push({ line: at.line, col: at.col + shift, length, name, owner, code });
    const field = (c as BlockCell).s.data[1];
    if (field !== undefined && field.t === K.Word) {
      fields.push({ line: at.line, col: at.col + shift + length + 1, length: spell(field.sym).length, name: spell(field.sym), head: name, owner });
    }
    // `items/:key`: a get-word in a path is a use of the word, read where the path is. Its place is found in the
    // text of the path, because a segment is not always written as its value is (`01` is 1).
    const data = (c as BlockCell).s.data;
    // only a path with a get-word needs its text, so the line is put together for those and once
    if (!data.some((e, k) => k > 0 && e.t === K.GetWord)) return;
    // the text of the path as written, which may run over several lines (a paren with a line break in it)
    const from = s.x - 1 + shift;
    const text = points.slice(from, s.x - 1 + s.y).join('');
    const written = pathSegments(text);
    if (written.length === data.length) {
      let offset = 0;
      for (let k = 0; k < data.length; k++) {
        const seg = written[k]!;
        const e = data[k]!;
        if (k > 0 && e.t === K.GetWord && seg === ':' + spell(e.sym)) {
          const place = placeAt(from + [...text.slice(0, offset)].length + 1, [...seg].length - 1);
          refs.push({ ...place, name: spell(e.sym), owner, code });
        }
        offset += seg.length + 1;
      }
    }
  };

  /** A block that is the body of a function belongs to it; its spec block holds the function's parameters. */
  const defOwner = (data: readonly Cell[], i: number, owner: string): { name: string; params: boolean; body: boolean } => {
    const before = data[i - 1];
    const before2 = data[i - 2];
    const before3 = data[i - 3];
    // name: func [spec] [body]   (i is the body)
    if (before !== undefined && before.t === K.Block && before2 !== undefined && before2.t === K.Word && MAKERS.has(spell(before2.sym))
      && before3 !== undefined && before3.t === K.SetWord) return { name: spell(before3.sym), params: false, body: true };
    // name: func [spec]   (i is the spec)
    if (before !== undefined && before.t === K.Word && MAKERS.has(spell(before.sym)) && before2 !== undefined && before2.t === K.SetWord) {
      return { name: spell(before2.sym), params: spell(before.sym) !== 'does', body: spell(before.sym) === 'does' };
    }
    return { name: owner, params: false, body: false };
  };

  /** A block runs as code when a control word leads to it: `if a > 1 [..]`, `either c [..] [..]`, `foreach x xs [..]`. */
  const runsAsCode = (data: readonly Cell[], i: number): boolean => {
    const prev = data[i - 1];
    // `find [a b] x`: the block is what the function is given
    if (prev !== undefined && prev.t === K.Word && !CONTROL.has(spell(prev.sym)) && isCall(spell(prev.sym))) return false;
    let j = i - 1;
    while (j >= 0 && data[j]!.t === K.Block) j--; // `either c [a] [b]`: the blocks before it
    for (; j >= 0; j--) {
      const c = data[j]!;
      if (c.t === K.Block || c.t === K.SetWord || c.t === K.Paren) return false;
      if (c.t === K.Word && CONTROL.has(spell(c.sym))) return true;
    }
    return false;
  };

  /** `foreach item items [...]` and `foreach [k v] map [...]` define their words. */
  const loopDefs = (data: readonly Cell[], sp: readonly Cell[], i: number, owner: string): void => {
    const first = data[i + 1];
    const add = (c: Cell | undefined, s: Cell | undefined): void => {
      const p = c !== undefined && c.t === K.Word ? placeOf(s) : null;
      if (p !== null && c !== undefined && c.t === K.Word) defs.push({ ...p, name: spell(c.sym), kind: 'variable', owner });
    };
    if (first === undefined) return;
    if (first.t === K.Word) add(first, sp[i + 1]);
    else if (first.t === K.Block) {
      const inner = sp[i + 1];
      if (inner !== undefined && inner.t === K.Block) first.s.data.forEach((c, k) => add(c, inner.s.data[k + 1]));
    }
  };

  const paramDefs = (spec: Series<Cell>, sp: readonly Cell[], owner: string): void => {
    spec.data.forEach((c, i) => {
      if (c.t !== K.Word) return;
      const p = placeOf(sp[i]);
      if (p !== null) defs.push({ ...p, name: spell(c.sym), kind: 'parameter', owner });
    });
  };

  walk(program.s.data, spans.s.data, '', true);
  const first = program.s.data[0];
  const head = program.s.data[1];
  let app: string | null = null;
  if (head !== undefined && head.t === K.Block) {
    const h = head.s.data;
    const at = h.findIndex(c => c.t === K.SetWord && spell(c.sym) === 'app');
    const v = at >= 0 ? h[at + 1] : undefined;
    if (v !== undefined && v.t === K.File) app = text(v);
    else if (v !== undefined && (v.t === K.None || (v.t === K.Word && spell(v.sym) === 'none'))) app = '';
  }
  const exports: string[] = [];
  if (head !== undefined && head.t === K.Block) {
    const at = head.s.data.findIndex(c => c.t === K.SetWord && spell(c.sym).toLowerCase() === 'exports');
    const list = at >= 0 ? head.s.data[at + 1] : undefined;
    if (list !== undefined && list.t === K.Block) for (const w of list.s.data) if (w.t === K.Word) exports.push(spell(w.sym));
  }
  const top = program.s.data;
  top.forEach((c, i) => {
    if (c.t !== K.Word || spell(c.sym).toLowerCase() !== 'export') return;
    const next = top[i + 1];
    if (next !== undefined && next.t === K.SetWord) exports.push(spell(next.sym));
    else if (next !== undefined && next.t === K.Block) for (const w of next.s.data) if (w.t === K.Word) exports.push(spell(w.sym));
  });
  return { error: null, defs, refs, fields, imports, exports, runs, inside, app, program: first !== undefined && first.t === K.Word && spell(first.sym).toLowerCase() === 'trebol' };
}

/** Words are the same when only their case differs, as the interpreter reads them: `Foo` and `foo`. */
export const sameWord = (a: string, b: string): boolean => a === b || sameSym(intern(a), intern(b));

/** The word under a position: a definition or a use. For the field of a path, `via` is the head word. */
export function wordAt(a: Analysis, line: number, col: number): { name: string; owner: string; via?: string } | null {
  const hit = (p: Place): boolean => p.line === line && col >= p.col && col <= p.col + p.length;
  const d = a.defs.find(hit);
  if (d !== undefined) return { name: d.name, owner: d.owner };
  const r = a.refs.find(hit);
  if (r !== undefined) return { name: r.name, owner: r.owner };
  const f = a.fields.find(hit);
  return f === undefined ? null : { name: f.name, owner: f.owner, via: f.head };
}

/** Where a word is defined for a use inside `owner`: its parameters and words first, then the file's. */
export function definitionOf(a: Analysis, name: string, owner: string): Def | null {
  for (let o = owner, hops = 0; o !== '' && hops < 100; o = a.inside[o] ?? '', hops++) {
    const mine = a.defs.find(d => sameWord(d.name, name) && d.owner === o);
    if (mine !== undefined) return mine;
  }
  return a.defs.find(d => sameWord(d.name, name) && d.owner === '') ?? null;
}
