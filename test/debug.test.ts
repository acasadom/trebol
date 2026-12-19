import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeRuntime, load, bindSeries, newTask, run, mold, callDepth,
  newProbe, setBreakpoints, frames, variables, evaluateIn, words, parts,
  type Task, type RunResult,
} from '../src/core/index.ts';

const PROG = [
  'add1: func [n] [',  // 1
  '  r: n + 1',        // 2
  '  r',               // 3
  ']',                 // 4
  'x: add1 1',         // 5
  'y: add1 x',         // 6
  'z: y',              // 7
].join('\n');

function start(src: string, file = 'prog.trb'): Task {
  const rt = makeRuntime();
  const code = load(src, { file });
  bindSeries(code.s, rt.user, true);
  const t = newTask(rt, code.s, code.i);
  t.probe = newProbe();
  return t;
}

/** Where the task is: line of the innermost frame, then function names. */
const where = (t: Task): string => frames(t).map(f => `${f.name}:${f.line}`).join(' < ');

/** Runs the task, resuming after each pause with `mode`, and lists the lines it paused at. */
function trace(t: Task, mode: 'into' | 'over' | 'out'): number[] {
  const lines: number[] = [];
  t.probe!.mode = 'into';
  for (let r = run(t); r.k === 'pause'; r = run(t)) {
    lines.push(frames(t)[0]!.line);
    t.probe!.mode = mode;
    t.probe!.depth = callDepth(t);
  }
  return lines;
}

describe('debugger probe', () => {
  test('a task with no probe runs as before', () => {
    const t = start(PROG);
    t.probe = null;
    const r = run(t);
    assert.equal(r.k, 'done');
    const z = evaluateIn(t, t.rt.user, 'z');
    assert.ok(z.ok);
    assert.equal(mold(z.value), '3');
  });

  test('a breakpoint inside a function pauses at each call, with the stack and the locals', () => {
    const t = start(PROG);
    setBreakpoints(t.probe!, 'prog.trb', [2]);
    let r: RunResult = run(t);
    assert.deepEqual(r, { k: 'pause', why: 'breakpoint' });
    assert.equal(where(t), 'add1:2 < (script):5');
    assert.deepEqual(variables(frames(t)[0]!.ctx).map(v => `${v.name}=${mold(v.value)}`).slice(0, 1), ['n=1']);
    r = run(t);
    assert.equal(r.k, 'pause');
    assert.equal(where(t), 'add1:2 < (script):6');
    assert.equal(mold(variables(frames(t)[0]!.ctx)[0]!.value), '2');
    assert.equal(run(t).k, 'done');
  });

  test('step into visits every statement, going down into functions', () => {
    assert.deepEqual(trace(start(PROG), 'into'), [1, 5, 2, 3, 6, 2, 3, 7]);
  });

  test('step over does not stop inside the function it calls', () => {
    assert.deepEqual(trace(start(PROG), 'over'), [1, 5, 6, 7]);
  });

  test('step out leaves the function', () => {
    const t = start(PROG);
    setBreakpoints(t.probe!, 'prog.trb', [2]);
    assert.equal(run(t).k, 'pause');
    t.probe!.mode = 'out';
    t.probe!.depth = callDepth(t);
    assert.equal(run(t).k, 'pause');
    assert.equal(where(t), '(script):6');
  });

  test('resuming does not pause twice on the statement it stopped at', () => {
    const t = start('a: 1 b: 2 c: 3', 'one.trb');
    setBreakpoints(t.probe!, 'one.trb', [1]);
    assert.equal(run(t).k, 'pause');
    assert.equal(run(t).k, 'done');
  });

  test('an expression is evaluated in the frame it is asked in', () => {
    const t = start(PROG);
    setBreakpoints(t.probe!, 'prog.trb', [3]);
    run(t);
    const f = frames(t)[0]!;
    const r = evaluateIn(t, f.ctx, 'n + r * 10');  // left to right: (1 + 2) * 10
    assert.ok(r.ok);
    assert.equal(mold(r.value), '30');
    const g = evaluateIn(t, frames(t)[1]!.ctx, 'add1 4');
    assert.ok(g.ok);
    assert.equal(mold(g.value), '5');
    const bad = evaluateIn(t, f.ctx, '1 / 0');
    assert.ok(!bad.ok);
  });

  test('an error nothing catches pauses before it unwinds; one that is caught does not', () => {
    const t = start('f: func [a] [\n  a / 0\n]\nf 1', 'err.trb');
    t.probe!.onError = true;
    assert.deepEqual(run(t), { k: 'pause', why: 'error' });
    assert.equal(where(t), 'f:2 < (script):4');
    const r = run(t);
    assert.equal(r.k, 'error');
    const c = start('r: attempt [1 / 0]\nr', 'caught.trb');
    c.probe!.onError = true;
    assert.equal(run(c).k, 'done');
  });

  test('words hides natives, or with globals what lib gave, and parts opens blocks and objects', () => {
    const t = start('items: [10 20]  o: make object! [a: 1  b: "x"]  total: 3  none-block: []');
    assert.equal(run(t).k, 'done');
    const rt = t.rt;
    const mine = (g: boolean) => words(rt, rt.user, g).map(v => v.name);
    assert.deepEqual(mine(true), ['items', 'o', 'total', 'none-block']);
    assert.equal(mine(false).includes('items'), true);
    assert.equal(mine(false).includes('add'), false);
    const get = (n: string) => words(rt, rt.user, true).find(v => v.name === n)!.value;
    assert.deepEqual(parts(get('items'))!.map(v => `${v.name}=${mold(v.value)}`), ['1=10', '2=20']);
    assert.deepEqual(parts(get('o'))!.map(v => `${v.name}=${mold(v.value)}`), ['a=1', 'b="x"']);
    assert.equal(parts(get('total')), null);
    assert.equal(parts(get('none-block')), null);
  });

  test('library code is not paused in, nor shown in the stack', () => {
    const t = start('foreach v [1 2] [\n  w: v\n]\n', 'lib.trb');
    const lines: string[] = [];
    t.probe!.mode = 'into';
    for (let r = run(t); r.k === 'pause'; r = run(t)) {
      const fs = frames(t);
      lines.push(`${fs[0]!.file}:${fs[0]!.line}`);
      t.probe!.mode = 'into';
    }
    assert.ok(lines.length > 0);
    assert.ok(lines.every(l => l.startsWith('lib.trb:')), lines.join(' '));
  });
});
