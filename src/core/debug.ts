// What a debugger reads from a paused task: the call stack, the variables of
// a frame, and the value of an expression in a frame. Reading only: pausing
// and stepping are the probe's (`probe.ts`). No DOM, no Node.

import { F, LIBRARY_FILES, newTask, run, type Task, type Frame } from './eval.ts';
import { spell } from './symbols.ts';
import { unpackPos, type Cell, type Ctx, type ObjectCell } from './values.ts';
import { K, isAnyBlock } from './kinds.ts';
import type { Runtime } from './eval.ts';
import { bindSeries, ctxFind } from './ctx.ts';
import { load, LoadError } from './lexer.ts';
import { form } from './mold.ts';
import { errorField } from './errors.ts';

/** One level of the call stack: a function call, or the program itself. */
export interface DebugFrame {
  /** The function's name as it was called, or `(script)` for the program. */
  readonly name: string;
  readonly file: string;
  /** 1-based, as the lexer counts. */
  readonly line: number;
  readonly col: number;
  /** Its arguments and locals (for the program: the user context). */
  readonly ctx: Ctx;
  /** How many calls are under this one: 0 for the program. */
  readonly depth: number;
}

export interface Variable {
  readonly name: string;
  readonly value: Cell;
}

/** Where a frame is in its source: the index of the expression it is on (or about to start). */
function place(f: Frame, library: boolean): { file: string; line: number; col: number } | null {
  if (f.k !== F.Do && f.k !== F.Expr && f.k !== F.Set) return null;
  const s = f.feed.s;
  if (s.file === undefined || (!library && LIBRARY_FILES.has(s.file))) return null;
  const i = f.k === F.Do && f.state === 0 ? f.feed.i : f.start;
  const pos = s.pos?.[i];
  if (pos === undefined || pos < 0) return null;
  const { line, col } = unpackPos(pos);
  return { file: s.file, line, col };
}

/**
 * The call stack, innermost first. Each level shows the innermost expression
 * of the program's own code it is running; a level with none (a library
 * function, a native) is left out unless `library` is true.
 */
export function frames(t: Task, library = false): DebugFrame[] {
  const out: DebugFrame[] = [];
  let calls = 0;
  for (const f of t.stack) if (f.k === F.Call) calls++;
  let here: { file: string; line: number; col: number } | null = null;
  for (let i = t.stack.length - 1; i >= 0; i--) {
    const f = t.stack[i]!;
    if (f.k === F.Call) {
      calls--;
      if (here !== null) out.push({ name: f.name === null ? 'function' : spell(f.name), ...here, ctx: f.ctx, depth: calls + 1 });
      here = null;
    } else if (here === null) {
      here = place(f, library);
    }
  }
  if (here !== null) out.push({ name: '(script)', ...here, ctx: t.rt.user, depth: 0 });
  return out;
}

/** The words of a context with their values, in the order they were added. */
export function variables(ctx: Ctx): Variable[] {
  return ctx.keys.map((k, i) => ({ name: spell(k), value: ctx.vals[i]! }));
}

/**
 * The words of a context a person wants to see: with `globals`, without what lib
 * gave every program; otherwise without natives and operators (a function's own
 * words are its arguments and locals).
 */
export function words(rt: Runtime, ctx: Ctx, globals: boolean): Variable[] {
  const out: Variable[] = [];
  ctx.keys.forEach((sym, n) => {
    const value = ctx.vals[n]!;
    if (value.t === K.Unset) return;
    if (globals) {
      const i = ctxFind(rt.lib, sym);
      if (i >= 0 && rt.lib.vals[i] === value) return;
    } else if (value.t === K.Native || value.t === K.Op) return;
    out.push({ name: spell(sym), value });
  });
  return out;
}

/** What a value holds, to open it: a block's elements numbered from 1, an object's fields; null for the rest. */
export function parts(v: Cell): Variable[] | null {
  if (isAnyBlock(v.t)) {
    const b = v as { s: { data: Cell[] }; i: number };
    return b.s.data.length > b.i ? b.s.data.slice(b.i).map((value, n) => ({ name: String(n + 1), value })) : null;
  }
  if (v.t === K.Object) {
    const o = v as ObjectCell;
    return o.ctx.keys.length > 0 ? variables(o.ctx) : null;
  }
  return null;
}

/**
 * Evaluates source in a frame's context: its own words first, then the user
 * context, then lib. The task runs to the end with no probe and no way to wait.
 */
export function evaluateIn(t: Task, ctx: Ctx, src: string): { ok: true; value: Cell } | { ok: false; message: string } {
  let code;
  try {
    code = load(src);
  } catch (e) {
    if (e instanceof LoadError) return { ok: false, message: e.message };
    throw e;
  }
  bindSeries(code.s, t.rt.lib);
  bindSeries(code.s, t.rt.user);
  if (ctx !== t.rt.user) bindSeries(code.s, ctx);
  const r = run(newTask(t.rt, code.s, code.i), 10_000_000);
  switch (r.k) {
    case 'done': return { ok: true, value: r.v };
    case 'error': return { ok: false, message: form(errorField(r.e, 'message')) };
    default: return { ok: false, message: 'it cannot wait or run that long' };
  }
}
