// Quiet points: the host repaints (afterPump) only when no task stopped in the middle of its work because its
// slice ran out. A short handler shows its changes when it ends, or at a `wait 0` it asks for; past VALVE ms
// without a quiet point the page is repainted anyway, so long work shows how far it went.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mold, getWord, intern, K, type WordCell } from '../src/core/index.ts';
import { startHost, runSource } from '../src/host/index.ts';
import { spawn, cancelTask, whenQuiet, taskResult, SLICE, VALVE } from '../src/host/scheduler.ts';
import { load, bindSeries } from '../src/core/index.ts';

const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

/** The value of a user word, molded. */
const word = (host: ReturnType<typeof startHost>, name: string): string => {
  const v = getWord({ t: K.Word, sym: intern(name), bind: host.rt.user } as WordCell);
  return v === null || v === undefined ? 'unset' : mold(v);
};

/** Records [a, b] at every repaint. */
function watch(host: ReturnType<typeof startHost>): string[] {
  const seen: string[] = [];
  host.sch.afterPump = () => seen.push(`${word(host, 'a')} ${word(host, 'b')}`);
  return seen;
}

// a loop long enough to take many slices
const LONG = `loop ${SLICE} [n: n + 1]`;

test('a handler longer than a slice is never seen half done: a set, b not yet', async () => {
  const host = startHost({ onError: () => {} });
  const seen = watch(host);
  await runSource(host, `a: 0 b: 0 n: 0 a: 1 ${LONG} b: 1`);
  await tick();
  assert.ok(seen.length > 0, 'it repaints once the handler ends');
  assert.ok(!seen.includes('1 0'), `no repaint between a: 1 and b: 1, saw ${JSON.stringify(seen)}`);
  assert.equal(seen.at(-1), '1 1');
});

test('wait 0 is a quiet point: the repaint sees what was set before it', async () => {
  const host = startHost({ onError: () => {} });
  const seen = watch(host);
  await runSource(host, `a: 0 b: 0 n: 0 a: 1 wait 0 ${LONG} b: 1`);
  await tick();
  assert.ok(seen.includes('1 0'), `wait 0 repaints, saw ${JSON.stringify(seen)}`);
  assert.equal(seen.at(-1), '1 1');
});

test('one long task holds the repaint of the others too, until it ends', async () => {
  const host = startHost({ onError: () => {} });
  const seen = watch(host);
  await runSource(host, 'a: 0 b: 0 n: 0');
  seen.length = 0;
  const long = load(`a: 1 ${LONG} ${LONG} b: 1`);
  bindSeries(long.s, host.rt.user, true);
  const ht = spawn(host.sch, long.s, long.i);
  await tick(0);
  // a short task ends while the long one is in the middle: still no repaint
  await runSource(host, 'n: n');
  await taskResult(ht);
  assert.ok(!seen.includes('1 0'), `saw ${JSON.stringify(seen)}`);
  assert.equal(seen.at(-1), '1 1');
});

test('a long task cancelled in the middle leaves the scheduler quiet again', async () => {
  const host = startHost({ onError: () => {} });
  const seen = watch(host);
  await runSource(host, 'a: 0 b: 0 n: 0');
  const long = load(`a: 1 forever [n: n + 1]`);
  bindSeries(long.s, host.rt.user, true);
  const ht = spawn(host.sch, long.s, long.i);
  await tick(20);
  seen.length = 0;
  cancelTask(host.sch, ht);
  await runSource(host, 'b: 2');
  await tick();
  assert.equal(seen.at(-1), '1 2', `a short task after the cancel repaints, saw ${JSON.stringify(seen)}`);
});

test('whenQuiet resolves after the repaint of the next quiet point, not in the middle of a long task', async () => {
  const host = startHost({ onError: () => {} });
  const seen = watch(host);
  await runSource(host, 'a: 0 b: 0 n: 0');
  const long = load(`a: 1 ${LONG} b: 1`);
  bindSeries(long.s, host.rt.user, true);
  spawn(host.sch, long.s, long.i);
  await tick(0);
  seen.length = 0;
  await whenQuiet(host.sch);
  assert.equal(word(host, 'b'), '1', 'it waits for the long task to end');
  assert.equal(seen.at(-1), '1 1', 'and for the repaint that shows it');
});

test('past VALVE ms without a quiet point the page is repainted anyway: long work shows how far it went', async () => {
  const host = startHost({ onError: () => {} });
  const seen = watch(host);
  // a: set at once, then work that takes three valves by the clock, then b:
  await runSource(host, `a: 0 b: 0 n: 0 a: 1 t: now/precise until [n: n + 1 (difference now/precise t) > to time! ${(3 * VALVE) / 1000}] b: 1`);
  await tick();
  const half = seen.filter(x => x === '1 0').length;
  assert.ok(half >= 2, `repaints while it works, about one per valve, saw ${half}`);
  assert.equal(seen.at(-1), '1 1');
});
