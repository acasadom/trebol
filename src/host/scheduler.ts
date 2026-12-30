// The task scheduler: runs Trebol tasks cooperatively on the JS event loop.
//
// Each task runs for a slice of steps, then the scheduler gives control back
// to the host (browser rendering, network callbacks) before continuing. A
// task that returns `await` is parked until its promise settles. Event
// handlers, `spawn` and timers all create new tasks here.
//
// The host repaints at quiet points: after a round in which no task is left in
// the middle of its work because its slice ran out. A handler shows its changes
// when it ends, waits (`wait 0` is the explicit one), or the debugger pauses
// it; never half of them, unless it works longer than VALVE: then the page is
// repainted anyway, about once per VALVE, so long work shows how far it went.
//
// Host resources (tasks, sockets, timers) are exposed to Trebol as handle!
// cells holding only a kind and a numeric id; the objects live in a table
// here, so no JS object is stored inside a Trebol value.

import {
  K, UNSET, intern, newTask, run, resume, resumeError, makeError, bindSeries, copyDeep, context,
  type Cell, type BlockCell, type ObjectCell, type Runtime, type Task, type Series, type Probe, type PauseWhy,
} from '../core/index.ts';

/** Steps a task runs before the scheduler yields to the host. */
export const SLICE = 10_000;

/** Milliseconds without a quiet point after which the host repaints anyway. */
export const VALVE = 100;

const clock: () => number = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

export interface HostTask {
  readonly id: number;
  readonly task: Task;
  state: 'ready' | 'waiting' | 'paused' | 'done' | 'failed' | 'cancelled';
  result: Cell;
  error: ObjectCell | null;
  /** Its last slice ran out in the middle of its work: the page must not see it yet. */
  midway: boolean;
  /** Aborts the operation the task is waiting on, if any. */
  abort: (() => void) | null;
  /** Called when the task finishes, fails or is cancelled. */
  readonly watchers: Array<(t: HostTask) => void>;
}

export interface Scheduler {
  readonly rt: Runtime;
  readonly ready: HostTask[];
  readonly byTask: WeakMap<Task, HostTask>;
  /** Reports errors of tasks nobody waits for. */
  onError: (e: ObjectCell, t: HostTask) => void;
  pumping: boolean;
  live: number;
  /** Tasks whose last slice ran out in the middle of their work. */
  midway: number;
  /** When the program stopped being quiet, or last repainted through the valve; null while quiet. */
  busySince: number | null;
  /**
   * Called after each round of slices that ends quiet (see `quiet`), and through the valve (`valve` true) after
   * VALVE ms of long work: the browser host syncs the DOM here.
   */
  afterPump: ((valve: boolean) => void) | null;
  /** Waiting for the next quiet point, after its `afterPump` (see `whenQuiet`). */
  readonly quietWaiters: Array<() => void>;
  /** The debugger: every task started gets this probe, and a pause stops the whole scheduler (see `resumeDebug`). */
  probe: Probe | null;
  /** Called when a task pauses; the task is then `sch.paused` and nothing runs until `resumeDebug`. */
  onPause: ((ht: HostTask, why: PauseWhy) => void) | null;
  paused: HostTask | null;
}

let nextId = 1;

/** What a handle! cell carries: never more than a kind and an id. */
interface HandleKey { readonly kind: string; readonly id: number }

/**
 * Host objects by the payload of their handle! cell. Cells are immutable and copies share the payload, so an
 * entry lives as long as some Trebol value still holds the handle: a finished task or a fired timer nobody
 * keeps goes with its handle, and one the app keeps can still be waited for.
 */
const resources = new WeakMap<HandleKey, unknown>();

/** Stores a host object and returns a handle! cell for it. */
export function makeHandle(kind: string, obj: unknown): Cell {
  const key: HandleKey = { kind, id: nextId++ };
  resources.set(key, obj);
  return { t: K.Handle, p: key };
}

export function handleOf<T>(c: Cell, kind: string): T | null {
  if (c.t !== K.Handle) return null;
  const h = c.p as HandleKey;
  return h.kind === kind ? (resources.get(h) as T | undefined) ?? null : null;
}

export function dropHandle(c: Cell): void {
  if (c.t === K.Handle) resources.delete(c.p as HandleKey);
}

const schedulers = new WeakMap<Runtime, Scheduler>();

export function makeScheduler(rt: Runtime, onError: Scheduler['onError']): Scheduler {
  const sch: Scheduler = { rt, ready: [], byTask: new WeakMap(), onError, pumping: false, live: 0, midway: 0, busySince: null, afterPump: null, quietWaiters: [], probe: null, onPause: null, paused: null };
  schedulers.set(rt, sch);
  return sch;
}

/** Whether a scheduler runs this runtime: a runtime of the core alone has none. */
export function hasScheduler(rt: Runtime): boolean {
  return schedulers.has(rt);
}

/** The scheduler running a task's runtime. */
export function schedulerOf(t: Task): Scheduler {
  const sch = schedulers.get(t.rt);
  // Host natives only run inside a scheduler; anything else is a host bug.
  if (sch === undefined) throw new Error('no scheduler for this runtime');
  return sch;
}

/** Starts a task for `code` (a block bound to the user context or deeper). */
export function spawn(sch: Scheduler, s: Series<Cell>, i = 0): HostTask {
  const task = newTask(sch.rt, s, i);
  task.probe = sch.probe;
  const ht: HostTask = { id: nextId++, task, state: 'ready', result: UNSET, error: null, midway: false, abort: null, watchers: [] };
  sch.byTask.set(task, ht);
  sch.live++;
  sch.ready.push(ht);
  schedule(sch);
  return ht;
}

/**
 * Runs a handler block as a new task with some words bound to values, e.g.
 * `value` for a message. The block is copied, so handlers never share state.
 */
export function spawnHandler(sch: Scheduler, body: BlockCell, words: Record<string, Cell>): HostTask {
  const names = Object.keys(words);
  const s = copyDeep(body.s, body.i);
  if (names.length > 0) {
    const ctx = context(names.map(n => intern(n)), names.map(n => words[n]!));
    bindSeries(s, ctx);
  }
  return spawn(sch, s, 0);
}

/**
 * Runs `fn` after the host had a chance to do its own work (render, I/O).
 * setImmediate where it exists (Node); a MessageChannel in browsers, which
 * unlike setTimeout(0) is not clamped to 4 ms.
 */
const defer: (fn: () => void) => void = (() => {
  const g = globalThis as { setImmediate?: (fn: () => void) => unknown };
  if (typeof g.setImmediate === 'function') return (fn: () => void) => void g.setImmediate!(fn);
  if (typeof MessageChannel === 'undefined') return (fn: () => void) => void setTimeout(fn, 0);
  const ch = new MessageChannel();
  const queue: Array<() => void> = [];
  (ch.port1 as unknown as { onmessage: () => void }).onmessage = () => queue.shift()?.();
  return (fn: () => void) => {
    queue.push(fn);
    ch.port2.postMessage(null);
  };
})();

function schedule(sch: Scheduler): void {
  if (sch.pumping) return;
  sch.pumping = true;
  defer(() => pump(sch));
}

/** Marks whether a task stopped in the middle of its work, keeping the scheduler's count. */
function setMidway(sch: Scheduler, ht: HostTask, on: boolean): void {
  if (ht.midway === on) return;
  ht.midway = on;
  sch.midway += on ? 1 : -1;
}

/**
 * Whether the program is at a quiet point: no task stopped in the middle of its work because its slice ran out,
 * or the debugger holds it. Only then may the page show what the tasks changed.
 */
export function quiet(sch: Scheduler): boolean {
  return sch.midway === 0 || sch.paused !== null;
}

function finish(sch: Scheduler, ht: HostTask, state: HostTask['state']): void {
  setMidway(sch, ht, false);
  ht.state = state;
  ht.abort = null;
  sch.live--;
  if (state === 'failed' && ht.watchers.length === 0) sch.onError(ht.error!, ht);
  for (const w of ht.watchers.splice(0)) w(ht);
}

/** Runs one slice of a ready task; true if it yielded and has more to do. */
function slice(sch: Scheduler, ht: HostTask): boolean {
  const r = run(ht.task, SLICE);
  setMidway(sch, ht, r.k === 'yield');
  switch (r.k) {
    case 'done':
      ht.result = r.v;
      finish(sch, ht, 'done');
      break;
    case 'error':
      ht.error = r.e;
      finish(sch, ht, 'failed');
      break;
    case 'yield':
      return true;
    case 'pause':
      ht.state = 'paused';
      sch.paused = ht;
      sch.onPause?.(ht, r.why);
      break;
    case 'await':
      ht.state = 'waiting';
      r.p.then(
        v => {
          if (ht.state !== 'waiting') return;
          ht.abort = null;
          resume(ht.task, v);
          ht.state = 'ready';
          sch.ready.push(ht);
          schedule(sch);
        },
        (e: unknown) => {
          if (ht.state !== 'waiting') return;
          ht.abort = null;
          resumeError(ht.task, asError(e));
          ht.state = 'ready';
          sch.ready.push(ht);
          schedule(sch);
        },
      );
      break;
  }
  return false;
}

/** Runs ready tasks, one slice each, until none is ready; then yields. */
function pump(sch: Scheduler): void {
  sch.pumping = false;
  if (sch.paused !== null) return;
  const batch = sch.ready.splice(0);
  for (let k = 0; k < batch.length; k++) {
    const ht = batch[k]!;
    if (ht.state === 'ready' && slice(sch, ht)) sch.ready.push(ht);
    if (sch.paused !== null) {
      // the rest of the round waits for the resume, in order
      sch.ready.unshift(...batch.slice(k + 1));
      break;
    }
  }
  if (quiet(sch)) {
    sch.busySince = null;
    sch.afterPump?.(false);
    // afterPump may start a reaction that runs out of its slices: then the quiet point is the next one
    if (quiet(sch)) for (const w of sch.quietWaiters.splice(0)) w();
  } else if (sch.busySince === null) {
    sch.busySince = clock();
  } else if (clock() - sch.busySince >= VALVE) {
    // long work: the page shows how far it went, about once per valve
    sch.busySince = clock();
    sch.afterPump?.(true);
  }
  if (sch.ready.length > 0) schedule(sch);
}

/** Resolves after the next quiet point's `afterPump`: the page then shows every task's work up to there. */
export function whenQuiet(sch: Scheduler): Promise<void> {
  return new Promise(resolve => {
    sch.quietWaiters.push(resolve);
    schedule(sch);
  });
}

/** Lets the task the debugger paused go on, and with it the rest of the program. */
export function resumeDebug(sch: Scheduler): void {
  const ht = sch.paused;
  if (ht === null) return;
  sch.paused = null;
  ht.state = 'ready';
  sch.ready.unshift(ht);
  schedule(sch);
}

/** Slices a task started with `runNow` may take before it waits its turn like the others. */
const NOW_SLICES = 10;

/**
 * Starts a task and runs it at once, before any other, until it ends or waits;
 * a long one goes on in turn with the rest. While the debugger has a task paused it waits for the resume.
 * The browser host runs reactions this way, between a round and the repaint that follows it.
 */
export function runNow(sch: Scheduler, s: Series<Cell>, i = 0): HostTask {
  const task = newTask(sch.rt, s, i);
  task.probe = sch.probe;
  const ht: HostTask = { id: nextId++, task, state: 'ready', result: UNSET, error: null, midway: false, abort: null, watchers: [] };
  sch.byTask.set(task, ht);
  sch.live++;
  // the debugger holds the program: this task goes on after the resume, in its turn
  if (sch.paused !== null) {
    sch.ready.push(ht);
    return ht;
  }
  let more = true;
  for (let n = 0; more && n < NOW_SLICES; n++) more = slice(sch, ht);
  if (more) {
    sch.ready.push(ht);
    schedule(sch);
  }
  return ht;
}

/** A rejected promise's reason as a Trebol error!. */
export function asError(e: unknown): ObjectCell {
  if (typeof e === 'object' && e !== null && (e as Cell).t === K.Error) return e as ObjectCell;
  const msg = e instanceof Error ? e.message : String(e);
  return makeError('access', 'host', msg);
}

/** Cancels a task: aborts what it waits on; watchers see a `cancelled` error. */
export function cancelTask(sch: Scheduler, ht: HostTask): void {
  if (ht.state === 'done' || ht.state === 'failed' || ht.state === 'cancelled') return;
  ht.abort?.();
  ht.error = makeError('access', 'cancelled', 'the task was cancelled');
  finish(sch, ht, 'cancelled');
}

/** A promise for the task's result; rejects with its error. */
export function taskResult(ht: HostTask): Promise<Cell> {
  return new Promise((resolve, reject) => {
    const settle = (t: HostTask) => (t.state === 'done' ? resolve(t.result) : reject(t.error ?? makeError('access', 'cancelled', 'the task was cancelled')));
    if (ht.state === 'done' || ht.state === 'failed' || ht.state === 'cancelled') settle(ht);
    else ht.watchers.push(settle);
  });
}
