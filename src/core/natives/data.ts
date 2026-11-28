// Data natives: making values, words and contexts, load/mold, and the few
// series natives the core needs before the full series set arrives.

import { mapData, keyOut } from '../maps.ts';
import { K, isAnyBlock, isAnyString, isAnyWord, kindName, type Kind } from '../kinds.ts';
import { intern, spell, canon } from '../symbols.ts';
import { splice } from '../series.ts';
import * as I64 from '../int64.ts';
import {
  ownMeta,
  NONE, UNSET, TRUE, FALSE, string, codePoints, text, datatype, typeset, context, object, blockOf, wordOf, pair,
  type Cell, type BlockCell, type StringCell, type WordCell, type Ctx, type ObjectCell, type OpaqueCell, type Series,
} from '../values.ts';
import { bindSeries, bindSelf, collectSetWords, copyDeep, ctxFind, getWord, setWord } from '../ctx.ts';
import { makeError } from '../errors.ts';
import { makeFunc, typesOf, P, type FuncDef, type NativeDef, type OpDef } from '../func.ts';
import { load, loadSpans, LoadError } from '../lexer.ts';
import { mold, form } from '../mold.ts';
import { pick, poke, blockFind, isMiss } from '../access.ts';
import type { Runtime, Step } from '../eval.ts';
import { native, value, fail, doBlock, hostCall } from './define.ts';
import { pushAll } from '../arrays.ts';
import { timeOfParts } from './text.ts';
import { touch } from '../values.ts';
import { bitsetOf } from '../bitset.ts';

/** Loads a string into a block bound to the user context. */
const TREBOL = canon(intern('trebol'));

/**
 * Where the code of a script starts: after a `Trebol [...]` header if it has
 * one. Returns the header block too (null without one).
 */
export function scriptStart(code: BlockCell): { header: BlockCell | null; start: number } {
  const d = code.s.data;
  const head = d[code.i];
  const hdr = d[code.i + 1];
  if (head?.t === K.Word && canon(head.sym) === TREBOL && hdr?.t === K.Block) return { header: hdr, start: code.i + 2 };
  return { header: null, start: code.i };
}

/** Takes a script header off freshly loaded code, as R3's load and do. */
function dropHeader(b: BlockCell): void {
  const { start } = scriptStart(b);
  if (start === b.i) return;
  splice(b.s, b.i, start - b.i, []);
  if (b.s.nl !== undefined && b.s.nl.length > b.i) b.s.nl[b.i] = false;
}

export function loadUser(rt: Runtime, src: StringCell): Step {
  let b: BlockCell;
  try {
    b = load(text(src));
  } catch (e) {
    // LoadError is the one exception on the normal path; it becomes a value here.
    if (e instanceof LoadError) return fail('syntax', 'load', e.message);
    throw e;
  }
  dropHeader(b);
  bindSeries(b.s, rt.user, true);
  return value(b);
}

// As in R3 and Red, text holding one value loads as that value; /all always gives a block.
native('load', '["Reads Trebol source text, or a file of it, into values: the value itself, or a block when there are several." source [string! binary! file! url!] /all "Gives a block even for one value"]', (t, f, v) => {
  let src = f.args[0]!;
  // bytes are UTF-8 text, as save gives them
  if (src.t === K.Binary) src = string(new TextDecoder().decode(new Uint8Array(src.s.data.slice(src.i))));
  if (f.phase === 0 && src.t !== K.String) {
    f.phase = 1;
    return hostCall(t, 'read', [src], 'read files');
  }
  const r = loadUser(t.rt, (f.phase === 1 ? v : src) as StringCell);
  if (r.k !== 'value' || f.args[1] === TRUE) return r;
  const b = r.v as BlockCell;
  return b.s.data.length === 1 ? value(b.s.data[0]!) : r;
});

native('load-spans', '["Where each value of Trebol source text sits in it, as an index x length pair; a block or paren gives a block of its own pair and its values\' spans." source [string!]]', (_t, f) => {
  try {
    return value(loadSpans(text(f.args[0] as StringCell)));
  } catch (e) {
    if (e instanceof LoadError) return fail('syntax', 'load', e.message);
    throw e;
  }
});

native('mold', '["The value as Trebol source text, the way you would type it." value [any-type!] /only /all]', (_t, f) =>
  textOf(() => mold(f.args[0]!, { only: f.args[1] === TRUE, all: f.args[2] === TRUE })));

native('form', '["The value as text for people to read." value [any-type!]]', (_t, f) => textOf(() => form(f.args[0]!)));

/**
 * The most characters mold and form give. Each one is a cell of the
 * string's series, so longer text would take gigabytes and could exhaust
 * the host's memory instead of failing cleanly.
 */
const MAX_TEXT = 2 ** 26;

/** The text `make` gives as a string!, or a clear error when it is too long. */
function textOf(make: () => string): Step {
  let s: string;
  try {
    s = make();
  } catch (e) {
    if (e instanceof RangeError && /invalid string length/i.test(e.message)) return fail('internal', 'too-long', 'the text would be longer than a string can hold');
    throw e;
  }
  if (s.length > MAX_TEXT) return fail('internal', 'too-long', `the text would have ${s.length} characters, more than the ${MAX_TEXT} mold and form give`);
  try {
    return value(string(s));
  } catch (e) {
    if (e instanceof RangeError && /invalid array length/i.test(e.message)) return fail('internal', 'too-long', `the text has ${s.length} characters, more than a string can hold`);
    throw e;
  }
}

// --- make ------------------------------------------------------------------------

/**
 * A new object from an optional prototype and a body. The prototype's
 * blocks and function bodies are copied and rebound to the new context, so
 * methods see the new object's fields; its strings are copied too.
 */
function makeObject(proto: Ctx | null, spec: BlockCell, kind: typeof K.Object | typeof K.Error): { obj: ObjectCell; body: Series<Cell> } {
  const ctx = context();
  if (proto !== null) {
    pushAll(ctx.keys, proto.keys);
    for (const v of proto.vals) ctx.vals.push(rebindValue(v, proto, ctx));
  }
  collectSetWords(spec.s, spec.i, ctx);
  const body = copyDeep(spec.s, spec.i);
  bindSeries(body, ctx);
  if (kind === K.Object) {
    ctx.self = true;
    bindSelf(body, ctx);
  }
  return { obj: { t: kind, ctx }, body };
}

function rebindValue(v: Cell, from: Ctx, to: Ctx): Cell {
  if (isAnyBlock(v.t)) {
    const b = v as BlockCell;
    return { t: b.t, s: copyDeep(b.s, 0, from, to), i: b.i };
  }
  if (v.t === K.Function) {
    const def = v.p as FuncDef;
    return { t: K.Function, p: { ...def, body: copyDeep(def.body, 0, from, to) } satisfies FuncDef };
  }
  // as R3: strings and binaries are copied too, so no two objects share one
  if (isAnyString(v.t) || v.t === K.Binary) {
    const s = v as StringCell;
    return { t: s.t, s: { data: s.s.data.slice() }, i: s.i } as Cell;
  }
  return v;
}

function makeOf(k: Kind, spec: Cell): Cell | string {
  switch (k) {
    case K.Function: {
      if (spec.t !== K.Block) break;
      const [s, b] = spec.s.data.slice(spec.i);
      if (s?.t !== K.Block || b?.t !== K.Block) return 'make function! needs [spec body]';
      const def = makeFunc(s, b);
      return typeof def === 'string' ? `bad function spec: ${def}` : { t: K.Function, p: def };
    }
    case K.Op: {
      if (spec.t !== K.Function && spec.t !== K.Native) break;
      return { t: K.Op, p: { fn: spec } };
    }
    case K.Map: {
      if (spec.t !== K.Block) break;
      const items = spec.s.data.slice(spec.i);
      if (items.length % 2 !== 0) return 'make map! needs key value pairs';
      return {
        t: K.Map,
        s: { data: mapData(items) },
      };
    }
    case K.Block: case K.Paren:
      if (spec.t === K.Integer) return { t: k, s: { data: [] }, i: 0 };
      if (isAnyBlock(spec.t)) return { t: k, s: { data: (spec as BlockCell).s.data.slice((spec as BlockCell).i) }, i: 0 };
      break;
    case K.String: case K.File: case K.Email: case K.Url: case K.Tag:
      if (spec.t === K.Integer) return { t: k, s: { data: [] }, i: 0 };
      return { t: k, s: { data: codePoints(form(spec)) }, i: 0 };
    case K.Binary:
      // make binary! 10 is empty, room kept for 10 bytes, as R3
      if (spec.t === K.Integer) return { t: k, s: { data: [] }, i: 0 } as Cell;
      break;
    case K.Bitset:
      if (spec.t === K.Bitset) return { t: K.Bitset, s: { data: spec.s.data.slice() }, neg: spec.neg };
      return bitsetOf(spec) ?? `cannot make bitset! from ${kindName(spec.t)}`;
    case K.Pair: {
      // make pair! [3 4], as R3
      if (spec.t !== K.Block) break;
      const [a, b] = spec.s.data.slice(spec.i);
      const n = (c: Cell | undefined) => (c?.t === K.Integer ? I64.toNumber(c.v) : c?.t === K.Decimal ? c.v : null);
      const x = n(a);
      const y = n(b);
      if (x === null || y === null) return 'make pair! needs two numbers';
      return pair(x, y);
    }
    case K.Time:
      // make time! [9 30], as R3
      if (spec.t === K.Block) return timeOfParts(spec.s.data.slice(spec.i)) ?? 'make time! needs hours, minutes and seconds: [9 30]';
      break;
    case K.Typeset: {
      if (spec.t !== K.Block) break;
      const bits = typesOf(spec);
      return typeof bits === 'string' ? bits : typeset(bits);
    }
    case K.Error:
      if (spec.t === K.String) return makeError('user', 'message', text(spec));
      break;
  }
  return `cannot make ${kindName(k)} from ${kindName(spec.t)}`;
}

native('make', '["Makes a new value of a type, or from a prototype object." type [any-value!] spec [any-value!]]', (_t, f) => {
  if (f.phase === 1) return value(f.data as ObjectCell);
  const type = f.args[0]!;
  const spec = f.args[1]!;
  let proto: Ctx | null = null;
  let kind: typeof K.Object | typeof K.Error = K.Object;
  if (type.t === K.Datatype && (type.k === K.Object || (type.k === K.Error && spec.t === K.Block))) {
    if (type.k === K.Error) {
      proto = makeError('user', 'message', '').ctx;
      kind = K.Error;
    }
  } else if (type.t === K.Object || type.t === K.Error) {
    proto = type.ctx;
    kind = type.t;
  } else if (type.t === K.Datatype) {
    // a size below zero or past 32 bits is out of range, as R3
    if (spec.t === K.Integer && (isAnyBlock(type.k) || isAnyString(type.k) || type.k === K.Binary || type.k === K.Bitset)
        && (I64.toNumber(spec.v) < 0 || I64.toNumber(spec.v) > 0x7fffffff)) {
      return fail('script', 'out-of-range', `${mold(spec)} is out of range`);
    }
    const made = makeOf(type.k, spec);
    return typeof made === 'string' ? fail('script', 'bad-make', made) : value(made);
  } else {
    return fail('script', 'bad-make', `cannot make from ${kindName(type.t)}`);
  }
  if (spec.t !== K.Block) return fail('script', 'bad-make', `make ${kindName(kind)} needs a block`);
  const { obj, body } = makeObject(proto, spec, kind);
  f.phase = 1;
  f.data = obj;
  return { k: 'do', s: body, i: 0 };
});

// --- words and contexts ----------------------------------------------------------

native('get', '["The value a word refers to." word [any-word!] /any]', (_t, f) => {
  const w = f.args[0] as WordCell;
  const v = getWord(w);
  if (v === null) return fail('script', 'not-bound', `${spell(w.sym)} is not bound to a context`);
  if (v.t === K.Unset && f.args[1] !== TRUE) return fail('script', 'no-value', `${spell(w.sym)} has no value`);
  return value(v);
});

native('set', '["Sets a word, or each word of a block, to a value." word [any-word! block!] value [any-type!]]', (_t, f) => {
  const target = f.args[0]!;
  const v = f.args[1]!;
  const words = target.t === K.Block ? target.s.data.slice(target.i) : [target];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (!isAnyWord(w.t)) return fail('script', 'bad-set', `cannot set ${mold(w)}`);
    const x = target.t === K.Block && v.t === K.Block ? v.s.data[v.i + i] ?? NONE : v;
    if (!setWord(w as WordCell, x)) return fail('script', 'not-bound', `${spell((w as WordCell).sym)} is not bound to a context`);
  }
  return value(v);
});

native('value?', '["True if the word has a value." word [any-word!]]', (_t, f) => {
  const v = getWord(f.args[0] as WordCell);
  return value(v !== null && v.t !== K.Unset ? TRUE : FALSE);
});

native('type?', '["The datatype of a value." value [any-type!] /word "Its name as a word, integer! for 3"]', (_t, f) => {
  const t = f.args[0]!.t;
  return value(f.args[1] !== TRUE ? datatype(t) : { t: K.Word, sym: intern(kindName(t)), bind: null });
});

// --- reflection: what help and source are written with ---------------------

/** The function an op! calls, or the value itself. */
const underOp = (c: Cell): Cell => (c.t === K.Op ? ((c as OpaqueCell).p as OpDef).fn : c);

native('spec-of', '["A copy of a function\'s spec block." value [any-function!]]', (_t, f) => {
  const c = underOp(f.args[0]!);
  const p = (c as OpaqueCell).p;
  const spec = c.t === K.Function ? (p as FuncDef).specBlock : (p as NativeDef).specBlock;
  return value({ t: K.Block, s: copyDeep(spec.s, spec.i), i: 0 });
});

native('body-of', '["A copy of a function\'s body block, or none for a native; for an object, its fields as field: value." value [any-function! any-object!]]', (_t, f) => {
  const c = underOp(f.args[0]!);
  if (c.t === K.Object || c.t === K.Error) {
    const out: Cell[] = [];
    c.ctx.keys.forEach((k, i) => out.push(wordOf(K.SetWord, k), c.ctx.vals[i]!));
    return value(blockOf(K.Block, out));
  }
  return value(c.t === K.Function ? { t: K.Block, s: copyDeep(((c as OpaqueCell).p as FuncDef).body), i: 0 } : NONE);
});

native('words-of', '["The words of an object or map, or the arguments, refinements and local words of a function." value [any-object! map! any-function!]]', (_t, f) => {
  const c = underOp(f.args[0]!);
  if (c.t === K.Object || c.t === K.Error) return value(blockOf(K.Block, c.ctx.keys.map(k => wordOf(K.Word, k))));
  if (c.t === K.Map) return value(blockOf(K.Block, c.s.data.filter((_v, i) => i % 2 === 0).map(keyOut)));
  // a function's arguments, refinements and local words, as its spec names them (R3)
  const p = (c as OpaqueCell).p;
  const spec = c.t === K.Function ? (p as FuncDef).spec : (p as NativeDef).spec;
  const out: Cell[] = [];
  let locals = false;
  for (const x of spec.params) {
    if (x.kind === P.Local && !locals) {
      out.push(wordOf(K.Refinement, intern('local')));
      locals = true;
    }
    out.push(wordOf(x.kind === P.Ref ? K.Refinement : K.Word, x.sym));
  }
  return value(blockOf(K.Block, out));
});

native('values-of', '["The values of an object or map." value [any-object! map!]]', (_t, f) => {
  const c = f.args[0]!;
  if (c.t === K.Map) return value(blockOf(K.Block, c.s.data.filter((_v, i) => i % 2 === 1)));
  return value(blockOf(K.Block, (c as ObjectCell).ctx.vals.slice()));
});

native('bind', '["Binds the words of a block to a context." words [block! any-word!] context [any-word! any-object!] /new /copy "Binds a deep copy and leaves the block as it was"]', (_t, f) => {
  let x = f.args[0]!;
  const c = f.args[1]!;
  const ctx = c.t === K.Object || c.t === K.Error ? c.ctx : (c as WordCell).bind;
  if (ctx === null) return fail('script', 'not-bound', `${mold(c)} is not bound to a context`);
  const all = f.args[2] === TRUE;
  if (x.t !== K.Block) {
    const w = x as WordCell;
    if (!all && ctxFind(ctx, w.sym) < 0) return value(w);
    return value({ t: w.t, sym: w.sym, bind: ctx });
  }
  if (f.args[3] === TRUE) x = { t: x.t, s: copyDeep(x.s, x.i), i: 0 };
  bindSeries(x.s, ctx, all);
  return value(x);
});

native('context?', '["The context a word is bound to, or none." word [any-word!]]', (_t, f) => {
  const ctx = (f.args[0] as WordCell).bind;
  return value(ctx === null ? NONE : object(ctx));
});

native('unset', '["Takes the value away from a word, or from each word of a block." word [any-word! block!]]', (_t, f) => {
  const target = f.args[0]!;
  const words = target.t === K.Block ? target.s.data.slice(target.i) : [target];
  for (const w of words) {
    if (!isAnyWord(w.t)) return fail('script', 'bad-set', `cannot unset ${mold(w)}`);
    if (!setWord(w as WordCell, UNSET)) return fail('script', 'not-bound', `${spell((w as WordCell).sym)} is not bound to a context`);
  }
  return value(UNSET);
});

native('in', '["The word of an object, bound to it, or none if the object has no such word." object [any-object!] word [any-word!]]', (_t, f) => {
  const obj = f.args[0] as ObjectCell;
  const w = f.args[1] as WordCell;
  return value(ctxFind(obj.ctx, w.sym) >= 0 ? { t: K.Word, sym: w.sym, bind: obj.ctx } : NONE);
});

native('use', '["Evaluates a block with words of its own, which exist only inside it." words [block! word!] body [block!]]', (_t, f, v) => {
  if (f.phase === 1) return value(v!);
  const words = f.args[0]!;
  const list = words.t === K.Block ? words.s.data.slice(words.i) : [words];
  if (list.some(w => !isAnyWord(w.t))) return fail('script', 'bad-words', 'use needs a block of words');
  const ctx = context(list.map(w => (w as WordCell).sym), list.map(() => NONE));
  const body = f.args[1] as BlockCell;
  const s = copyDeep(body.s, body.i);
  bindSeries(s, ctx);
  f.phase = 1;
  return doBlock({ t: K.Block, s, i: 0 });
});

// --- minimal series ----------------------------------------------------------------

native('length?', '["The number of values from the series\' position to its tail; the bits of a bitset." series [series! map! object! bitset!]]', (_t, f) => {
  const x = f.args[0]!;
  if (x.t === K.Map) return value({ t: K.Integer, v: x.s.data.length / 2 });
  if (x.t === K.Bitset) return value({ t: K.Integer, v: x.s.data.length * 8 });
  if (x.t === K.Object || x.t === K.Error) return value({ t: K.Integer, v: x.ctx.keys.length });
  const s = x as BlockCell | StringCell;
  return value({ t: K.Integer, v: Math.max(0, s.s.data.length - s.i) });
});

native('pick', '["The value at a position in a series, or at a key of a map, object, pair, tuple, date or time." series [any-value!] index [any-value!]]', (_t, f) => {
  const r = pick(f.args[0]!, f.args[1]!);
  return isMiss(r) ? fail('script', r.miss, r.msg) : value(r);
});

native('poke', '["Sets the value at a position in a series, or at a key of a map or object; gives the value." series [any-value!] index [any-value!] value [any-value!]]', (_t, f) => {
  const m = poke(f.args[0]!, f.args[1]!, f.args[2]!);
  return m !== null ? fail('script', m.miss, m.msg) : value(f.args[2]!);
});

// put, as in R3 and Red: a map or object gets the key set; a block has the value
// after the key replaced, or the key and value appended when the key is missing.
native('put', '["Sets the value of a key; gives the value." series [map! object! block!] key [any-value!] value [any-value!]]', (_t, f) => {
  const [x, key, v] = f.args as [Cell, Cell, Cell];
  if (x.t === K.Block) {
    const at = blockFind(x.s, x.i, key);
    if (at < 0 || at + 1 >= x.s.data.length) {
      const items = at < 0 ? [key, v] : [v];
      ownMeta(x.s);
      touch(x.s);
      x.s.data.push(...items);
      if (x.s.nl) x.s.nl.push(...items.map(() => false));
      if (x.s.pos) x.s.pos.push(...items.map(() => -1));
    } else {
      x.s.data[at + 1] = v;
      touch(x.s);
    }
    return value(v);
  }
  const m = poke(x, key, v);
  return m !== null ? fail('script', m.miss, m.msg) : value(v);
});
