// The app of test/fixtures/graph-spec/app.trb for the browser tests of the graph: built once per test file with
// trebol-graph next to it, a page loaded anew for each test, the four nodes it draws, and what its handlers say.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import type { Dev } from '../../tools/dev.ts';
import { serve, open, run, until, place, shot, useDecoder, type Opened, type Pos, type Shot } from './graph.ts';

let dir = '';
let dev: Dev;
let browser: Browser;
const pages: Page[] = [];

/** Builds and serves the app before the tests of the file, and takes it away after them. */
export function useApp(): void {
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'trebol-graph-spec-'));
    dev = await serve(dir, 'app');
    browser = await chromium.launch();
    await useDecoder(browser);
  });
  after(async () => {
    await browser?.close();
    await dev?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });
}

/** A page of the app loaded anew; the pages of earlier tests are closed. */
export async function fresh(opts: { reducedMotion?: 'reduce' } = {}): Promise<Opened> {
  for (const p of pages.splice(0)) await p.close();
  const o = await open(browser, dev, opts);
  pages.push(o.page);
  return o;
}

export const graph = (page: Page) => page.locator('.tb-widget').first();

/** The four nodes pinned in a cross: 1 (red) left, 2 (blue) in the middle, 3 (green) right, 4 (orange) apart. */
export const CROSS: Pos[] = [[1, -150, 0, true], [2, 0, 0, true], [3, 150, 0, true], [4, 0, -150, true]];

/** Gives the graph the four nodes (placed as `ps` says, unless null), fits it, and shows what it draws. */
export async function four(page: Page, ps: Pos[] | null = CROSS): Promise<Shot> {
  await run(page, 'four');
  if (ps) await run(page, `g/positions: ${place(ps)} true`);
  await run(page, `act g 'fit  true`);
  await page.waitForTimeout(600);
  return shot(graph(page));
}

export type Said = { n: number; kind: unknown; ids: unknown };
const parse = (s: string | undefined): unknown => {
  if (s === undefined) return undefined;
  try { return JSON.parse(s); } catch { return s; }
};
/** What a handler of the app said last: SEL n|kind|ids, EXP n|id, MENU n|item|ids. */
export async function said(page: Page, prefix: string): Promise<Said> {
  const t = await page.getByText(new RegExp(`^${prefix} \\d+`)).innerText();
  const [head, kind, ids] = t.split('|');
  return { n: Number(head!.split(' ')[1]), kind: parse(kind), ids: parse(ids) };
}
/** Waits for the next on-select (or on-expand, on-menu) after the count `n`. */
export async function next(page: Page, prefix: 'SEL' | 'EXP' | 'MENU', n: number): Promise<Said> {
  return until(async () => { const s = await said(page, prefix); return s.n > n ? s : undefined; }, 4000, `no ${prefix} after ${n}`);
}
export const sorted = (v: unknown): unknown => Array.isArray(v) ? [...v].sort() : v;
export const clean = (o: Opened): string[] => o.errors.filter(e => !/favicon/.test(e));

/** A point of the face's background, away from every node and edge. */
export function background(s: Shot): { x: number; y: number } {
  return { x: s.box.x + 8, y: s.box.y + s.box.height - 8 };
}
