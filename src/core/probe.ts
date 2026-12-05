// The debugger's probe: plain data on a task, and the rule that decides when
// the evaluator pauses. A task with no probe pays one null check per block
// expression; see `eval.ts` (`probeStart`) for where it is asked.
//
// The probe holds no closures, so it ports to Zig as a struct and two maps.

/** Why a task paused. */
export type PauseWhy = 'breakpoint' | 'step' | 'error';

/** How the task goes on after a pause. */
export type StepMode =
  /** Until a breakpoint (or an error, with `onError`). */
  | 'run'
  /** To the next statement, whatever the call depth. */
  | 'into'
  /** To the next statement at the same call depth or shallower. */
  | 'over'
  /** To the next statement at a shallower call depth than `depth`. */
  | 'out';

export interface Probe {
  /** Breakpoints: file (as the lexer was given it) to the lines that hold one. */
  breaks: Map<string, Set<number>>;
  mode: StepMode;
  /** The call depth `over` and `out` compare with: set it when the task paused. */
  depth: number;
  /** Pause on code from Trebol's own library too (default: only the program's code). */
  library: boolean;
  /** Pause on an error no `try`/`attempt` will catch, before the stack unwinds. */
  onError: boolean;
  /** Set by the evaluator when it decides to pause; the run loop reads and clears it. */
  hit: PauseWhy | null;
  /** The statement the task paused at, so that resuming does not pause on it again. */
  resumeAt: { frame: object; i: number } | null;
  /** The frame and line of the last pause, so two statements on one line do not both hit a breakpoint. */
  lastStop: { frame: object; line: number } | null;
  /** The error thrown that was already reported, so resuming unwinds it instead of pausing again. */
  reported: object | null;
}

export function newProbe(): Probe {
  return { breaks: new Map(), mode: 'run', depth: 0, library: false, onError: false, hit: null, resumeAt: null, lastStop: null, reported: null };
}

/** Replaces the breakpoints of one file. */
export function setBreakpoints(p: Probe, file: string, lines: readonly number[]): void {
  if (lines.length === 0) p.breaks.delete(file);
  else p.breaks.set(file, new Set(lines));
}

/**
 * Asked at the start of a statement (`frame` is the block's Do frame, `i` the
 * index of the statement in it). True when the task must pause here; `hit`
 * then says why.
 */
export function probeHit(p: Probe, frame: object, i: number, file: string, line: number, depth: () => number): boolean {
  const r = p.resumeAt;
  if (r !== null && r.frame === frame && r.i === i) {
    // the statement the task is resuming from
    p.resumeAt = null;
    return false;
  }
  const last = p.lastStop;
  let why: PauseWhy | null = null;
  if (p.breaks.get(file)?.has(line) === true && !(last !== null && last.frame === frame && last.line === line)) why = 'breakpoint';
  else if (p.mode === 'into') why = 'step';
  else if (p.mode === 'over') {
    if (depth() <= p.depth) why = 'step';
  } else if (p.mode === 'out') {
    if (depth() < p.depth) why = 'step';
  }
  if (why === null) return false;
  p.hit = why;
  p.mode = 'run';
  p.resumeAt = { frame, i };
  p.lastStop = { frame, line };
  return true;
}
