// How much of each frame the layout of trebol-graph takes, in headless Chromium with a slow CPU: while nobody
// touches the graph it comes to rest in about the time its work takes, as with motion off where it runs with no
// drawing at all, not in many short frames that wait for the browser; while the person moves the pointer over it
// the frames stay short. Both are measured against the same machine, so they hold on a fast one and a slow one.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import type { Dev } from '../../tools/dev.ts';
import { serve, open, run, type Opened } from './graph.ts';

const RATE = 6;
let dir = '';
let dev: Dev;
let browser: Browser;
const pages: Page[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-graph-pace-'));
  dev = await serve(dir, 'big');
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function fresh(reducedMotion: 'reduce' | 'no-preference'): Promise<Opened> {
  for (const p of pages.splice(0)) await p.close();
  const o = await open(browser, dev, { reducedMotion });
  pages.push(o.page);
  return o;
}

interface Settled { took: number; frames: number[] }

/**
 * Sets the 1,000 nodes and 5,000 edges at RATE times slower CPU and reads, in the page, the time to the graph's
 * change (at rest) and the time between the frames on the way. With `wiggle` the pointer moves over the graph
 * every 50 ms until then.
 */
async function settle(o: Opened, wiggle = false): Promise<Settled> {
  await run(o.page, 'make-big');
  const cdp = await o.page.context().newCDPSession(o.page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  try {
    await o.page.evaluate(wiggle => {
      const w = window as unknown as { __pRest: number; __pFrames: number[]; __pT0: number };
      w.__pRest = 0;
      w.__pFrames = [];
      const g = document.querySelector('trebol-graph')!;
      g.addEventListener('change', () => { w.__pRest ||= performance.now(); });
      let last = 0;
      const frame = (t: number): void => {
        if (w.__pRest > 0) return;
        if (last > 0 && w.__pT0 > 0) w.__pFrames.push(t - last);
        last = t;
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      if (wiggle) {
        const r = g.getBoundingClientRect();
        let i = 0;
        const move = (): void => {
          if (w.__pRest > 0) return;
          i++;
          g.dispatchEvent(new PointerEvent('pointermove', {
            bubbles: true, clientX: r.left + 20 + (i % 7), clientY: r.top + 20, pointerType: 'mouse',
          }));
          setTimeout(move, 50);
        };
        move();
      }
    }, wiggle);
    const t0 = await o.page.evaluate(() => {
      const w = window as unknown as { __pT0: number };
      return (w.__pT0 = performance.now());
    });
    await run(o.page, 'g/nodes: big-nodes  g/edges: big-edges  true');
    await o.page.waitForFunction(() => (window as unknown as { __pRest: number }).__pRest > 0, undefined, { timeout: 60000 });
    return await o.page.evaluate(t0 => {
      const w = window as unknown as { __pRest: number; __pFrames: number[] };
      return { took: w.__pRest - t0, frames: w.__pFrames };
    }, t0);
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

describe(`the layout's share of each frame at ${RATE}x CPU`, () => {
  // before frames were shared this way it took more than four times as long here; on a machine as slow as a
  // shared CI runner at 6x, where each frame costs the browser far more, the share is smaller (about twice)
  test('left alone, the graph comes to rest in under three times the time its layout takes with no drawing', async () => {
    const quiet = await settle(await fresh('reduce'));
    const moving = await settle(await fresh('no-preference'));
    assert.ok(moving.took < 3 * quiet.took,
      `at rest in ${Math.round(moving.took)} ms drawn, ${Math.round(quiet.took)} ms with motion off`);
  });

  test('while the pointer moves over it, the frames on the way to rest are shorter than when nobody touches it', async () => {
    const alone = await settle(await fresh('no-preference'));
    const touched = await settle(await fresh('no-preference'), true);
    assert.ok(touched.frames.length > 5 && alone.frames.length > 5, 'frames on the way to rest');
    assert.ok(median(touched.frames) < median(alone.frames),
      `median frame ${Math.round(median(touched.frames))} ms touched, ${Math.round(median(alone.frames))} ms alone`);
  });
});
