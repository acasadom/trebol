import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRuntime, load, bindSeries, newProbe, setBreakpoints } from '../src/core/index.ts';
import { makeScheduler, spawn, runNow, resumeDebug } from '../src/host/scheduler.ts';

const tick = () => new Promise(r => setTimeout(r, 5));

test('a task started with runNow while another is paused waits; neither is lost', async () => {
  const rt = makeRuntime();
  const sch = makeScheduler(rt, () => {});
  sch.probe = newProbe();
  setBreakpoints(sch.probe, 'a.trb', [2]);
  setBreakpoints(sch.probe, 'b.trb', [2]);
  const code = (src: string, file: string) => {
    const c = load(src, { file });
    bindSeries(c.s, rt.user, true);
    return c;
  };
  const a = code('x: 1\ny: 2', 'a.trb');
  const b = code('u: 1\nv: 2', 'b.trb');
  const first = spawn(sch, a.s, a.i);
  await tick();
  assert.equal(sch.paused, first);
  const second = runNow(sch, b.s, b.i);
  assert.equal(sch.paused, first, 'the paused task stays the one the debugger sees');
  assert.equal(second.state, 'ready');
  resumeDebug(sch);
  await tick();
  assert.equal(first.state, 'done');
  assert.equal(sch.paused, second, 'the second task stops at its own breakpoint after the first one is done');
  resumeDebug(sch);
  await tick();
  assert.equal(second.state, 'done');
  assert.equal(sch.paused, null);
});
