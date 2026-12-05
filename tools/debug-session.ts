// The logic of a debug session: Debug Adapter Protocol requests in, responses
// and events out, with no I/O of its own (`debug-adapter.ts` frames it on
// stdio; the tests call `handle` directly).
//
// One "thread": when any task pauses, the whole program stops (the scheduler
// holds every task), and a resume lets all of them go on.

import { readFile } from 'node:fs/promises';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  K, kindName, bindSeries, scriptStart, load, LoadError, mold, form, errorField, isAnyBlock, callDepth,
  newProbe, setBreakpoints, frames, variables, evaluateIn, ctxFind,
  type Cell, type Ctx, type Task, type DebugFrame, type ObjectCell, type PauseWhy, type Variable,
} from '../src/core/index.ts';
import { spawn, resumeDebug, output, report, type Host, type HostTask } from '../src/host/index.ts';
import { consoleHost } from './console.ts';

export interface Request { seq: number; type: 'request'; command: string; arguments?: any }
type Body = Record<string, unknown> | undefined;

const THREAD = 1;
const SHOWN = 200;

/** A value as the variables pane shows it: mold, cut short. */
const show = (v: Cell): string => {
  const m = mold(v);
  return m.length > SHOWN ? `${m.slice(0, SHOWN)}...` : m;
};

export class DebugSession {
  private seq = 1;
  private host: Host | null = null;
  private readonly probe = newProbe();
  private program = '';
  private stopOnEntry = false;
  private main: HostTask | null = null;
  private frameList: DebugFrame[] = [];
  /** variablesReference -> what to list; ids start at 1 and are rebuilt at each stop. */
  private refs = new Map<number, () => Variable[]>();
  private nextRef = 1;
  private pauseAsked = false;
  private restoreOutput: (() => void) | null = null;

  private readonly send: (msg: object) => void;

  constructor(send: (msg: object) => void) {
    this.send = send;
  }

  private event(event: string, body?: Body): void {
    this.send({ seq: this.seq++, type: 'event', event, body });
  }

  private respond(req: Request, body?: Body): void {
    this.send({ seq: this.seq++, type: 'response', request_seq: req.seq, success: true, command: req.command, body });
  }

  private fail(req: Request, message: string): void {
    this.send({ seq: this.seq++, type: 'response', request_seq: req.seq, success: false, command: req.command, message });
  }

  /** The program's file or URL as the lexer was given it, for a path from the editor. */
  private keys(path: string): string[] {
    return [path, pathToFileURL(path).href];
  }

  async handle(req: Request): Promise<void> {
    const a = req.arguments ?? {};
    try {
      switch (req.command) {
        case 'initialize':
          this.respond(req, {
            supportsConfigurationDoneRequest: true,
            supportsEvaluateForHovers: true,
            supportsTerminateRequest: true,
            exceptionBreakpointFilters: [{ filter: 'uncaught', label: 'Uncaught errors', default: true }],
          });
          this.event('initialized');
          return;
        case 'launch':
          this.program = resolve(String(a.program));
          this.stopOnEntry = a.stopOnEntry === true;
          this.begin(resolve(String(a.cwd ?? dirname(this.program))));
          this.respond(req);
          return;
        case 'setBreakpoints': {
          const path = resolve(String(a.source?.path));
          const lines: number[] = (a.breakpoints ?? []).map((b: { line: number }) => b.line);
          for (const k of this.keys(path)) setBreakpoints(this.probe, k, lines);
          this.respond(req, { breakpoints: lines.map(line => ({ verified: true, line })) });
          return;
        }
        case 'setExceptionBreakpoints':
          this.probe.onError = (a.filters ?? []).includes('uncaught');
          this.respond(req);
          return;
        case 'configurationDone':
          this.respond(req);
          await this.start();
          return;
        case 'threads':
          this.respond(req, { threads: [{ id: THREAD, name: 'main' }] });
          return;
        case 'stackTrace': {
          const list = this.frameList;
          this.respond(req, {
            stackFrames: list.map((f, id) => ({ id, name: f.name, line: f.line, column: f.col, source: this.source(f.file) })),
            totalFrames: list.length,
          });
          return;
        }
        case 'scopes': {
          const f = this.frameList[a.frameId];
          if (f === undefined) return this.fail(req, 'no such frame');
          const scopes = [];
          if (f.depth > 0) scopes.push({ name: 'Locals', variablesReference: this.ref(() => this.listCtx(f.ctx, false)), expensive: false });
          scopes.push({ name: 'Globals', variablesReference: this.ref(() => this.listCtx(this.task()!.rt.user, true)), expensive: false });
          this.respond(req, { scopes });
          return;
        }
        case 'variables': {
          const list = this.refs.get(a.variablesReference);
          this.respond(req, { variables: list === undefined ? [] : list().map(v => this.describe(v)) });
          return;
        }
        case 'continue':
          this.go('run');
          this.respond(req, { allThreadsContinued: true });
          return;
        case 'next': this.go('over'); this.respond(req); return;
        case 'stepIn': this.go('into'); this.respond(req); return;
        case 'stepOut': this.go('out'); this.respond(req); return;
        case 'pause':
          // a running program stops at its next statement (the scheduler yields every few thousand steps)
          this.pauseAsked = true;
          this.probe.mode = 'into';
          this.respond(req);
          return;
        case 'evaluate': {
          const t = this.task();
          const f = this.frameList[a.frameId ?? 0];
          if (t === null || f === undefined) return this.fail(req, 'the program is not paused');
          const r = evaluateIn(t, f.ctx, String(a.expression));
          if (!r.ok) return this.fail(req, r.message);
          this.respond(req, { result: show(r.value), variablesReference: this.expandable(r.value) });
          return;
        }
        case 'disconnect':
        case 'terminate':
          this.respond(req);
          this.stop();
          this.event('terminated');
          return;
        default:
          this.fail(req, `unsupported request: ${req.command}`);
      }
    } catch (e) {
      this.fail(req, e instanceof Error ? e.message : String(e));
    }
  }

  /** Whether the session is over: the client disconnected or the program ended. */
  done = false;

  /** The program's paused task, if it is paused. */
  private task(): Task | null {
    return this.host?.sch.paused?.task ?? null;
  }

  private begin(cwd: string): void {
    this.host = consoleHost(cwd);
    this.host.sch.probe = this.probe;
    this.host.sch.onPause = (_ht, why) => this.paused(why);
    const prev = { line: output.line, warn: output.warn };
    output.line = text => this.event('output', { category: 'stdout', output: `${text}\n` });
    output.warn = text => this.event('output', { category: 'console', output: `Trebol: ${text}\n` });
    this.restoreOutput = () => Object.assign(output, prev);
  }

  private async start(): Promise<void> {
    const host = this.host!;
    let code;
    try {
      code = load(await readFile(this.program, 'utf8'), { file: this.program });
    } catch (e) {
      const msg = e instanceof LoadError ? `** Syntax error: ${e.message}` : `** ${(e as Error).message}`;
      this.event('output', { category: 'stderr', output: `${msg}\n` });
      this.finish(1);
      return;
    }
    bindSeries(code.s, host.rt.user, true);
    if (this.stopOnEntry) this.probe.mode = 'into';
    this.main = spawn(host.sch, code.s, scriptStart(code).start);
    this.main.watchers.push(ht => {
      if (ht.state === 'failed') this.event('output', { category: 'stderr', output: `${report(ht.error!)}\n` });
      this.finish(ht.state === 'done' ? 0 : 1);
    });
  }

  private finish(exitCode: number): void {
    if (this.done) return;
    this.done = true;
    this.restoreOutput?.();
    this.event('exited', { exitCode });
    this.event('terminated');
  }

  private stop(): void {
    this.done = true;
    this.restoreOutput?.();
    this.restoreOutput = null;
  }

  /** Lets the program go on in a mode: run to a breakpoint, or one kind of step. */
  private go(mode: 'run' | 'into' | 'over' | 'out'): void {
    const t = this.task();
    if (t === null) return;
    this.probe.mode = mode;
    this.probe.depth = callDepth(t);
    this.frameList = [];
    this.refs.clear();
    resumeDebug(this.host!.sch);
  }

  private paused(why: PauseWhy): void {
    const t = this.task()!;
    this.frameList = frames(t);
    this.refs.clear();
    this.nextRef = 1;
    let reason: string = why === 'error' ? 'exception' : why;
    if (this.pauseAsked && why === 'step') reason = 'pause';
    this.pauseAsked = false;
    const text = why === 'error' ? form(errorField(t.thrown!.v as ObjectCell, 'message')) : undefined;
    this.event('stopped', { reason, threadId: THREAD, allThreadsStopped: true, text });
  }

  private source(file: string): { name: string; path: string } {
    const path = file.startsWith('file:') ? fileURLToPath(file) : file;
    return { name: basename(path), path };
  }

  private ref(list: () => Variable[]): number {
    const id = this.nextRef++;
    this.refs.set(id, list);
    return id;
  }

  /** The words of a context; for the globals, without what lib gave every program. */
  private listCtx(ctx: Ctx, globals: boolean): Variable[] {
    const lib = this.host!.rt.lib;
    const out: Variable[] = [];
    ctx.keys.forEach((sym, n) => {
      const value = ctx.vals[n]!;
      if (value.t === K.Unset) return;
      if (globals) {
        const i = ctxFind(lib, sym);
        if (i >= 0 && lib.vals[i] === value) return;
      } else if (value.t === K.Native || value.t === K.Op) return;
      out.push(...variables({ ...ctx, keys: [sym], vals: [value] }));
    });
    return out;
  }

  /** The variablesReference of a value that has parts to list, or 0. */
  private expandable(v: Cell): number {
    if (isAnyBlock(v.t)) {
      const b = v as { s: { data: Cell[] }; i: number };
      return b.s.data.length > b.i ? this.ref(() => b.s.data.slice(b.i).map((value, n) => ({ name: String(n + 1), value }))) : 0;
    }
    if (v.t === K.Object) {
      const o = v as ObjectCell;
      return o.ctx.keys.length > 0 ? this.ref(() => variables(o.ctx)) : 0;
    }
    return 0;
  }

  private describe(v: Variable): Record<string, unknown> {
    return { name: v.name, value: show(v.value), type: kindName(v.value.t), variablesReference: this.expandable(v.value) };
  }
}
