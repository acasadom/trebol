// What the browser tests of the graph add-on share: trebol-graph installed next to a built app, as
// `npm install trebol-graph` would put it (addons/graph, built); an app opened in Chromium that the test drives
// through a code field of its own; and what the graph shows on the screen, read from its pixels.

import assert from 'node:assert/strict';
import { copyFile, mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, CDPSession, Locator, Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

export async function withGraph(dir: string): Promise<void> {
  await mkdir(join(dir, 'node_modules'), { recursive: true });
  await symlink(fileURLToPath(new URL('../../addons/graph', import.meta.url)), join(dir, 'node_modules', 'trebol-graph'), 'dir');
}

/** Builds test/fixtures/graph-spec/<fixture>.trb as the app.trb of an app of its own, with the add-on next to it. */
export async function serve(dir: string, fixture: string, graph = true): Promise<Dev> {
  const app = join(dir, fixture);
  const src = join(app, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL(`../fixtures/graph-spec/${fixture}.trb`, import.meta.url), join(src, 'app.trb'));
  if (graph) await withGraph(app);
  await buildApp(src, join(app, 'site'));
  return startDev({ root: join(app, 'site'), port: 0 });
}

export type Opened = { page: Page; console: string[]; errors: string[]; requests: string[] };

/**
 * Opens a served app. Before any script of the page runs it counts requestAnimationFrame calls and keeps the
 * names window had, so a test can tell what costs frames and what the page added.
 */
export async function open(browser: Browser, dev: Dev, opts: { reducedMotion?: 'reduce' | 'no-preference'; graphs?: boolean; hasTouch?: boolean } = {}): Promise<Opened> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 }, reducedMotion: opts.reducedMotion ?? 'no-preference', hasTouch: opts.hasTouch ?? false });
  const out: Opened = { page, console: [], errors: [], requests: [] };
  page.on('console', m => {
    out.console.push(`${m.type()}: ${m.text()}`);
    if (m.type() === 'error' || m.type() === 'warning') out.errors.push(m.text());
  });
  page.on('pageerror', e => { out.errors.push(String(e)); out.console.push(`pageerror: ${String(e)}`); });
  page.on('request', r => out.requests.push(r.url()));
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const names = Object.getOwnPropertyNames(window);
    let frames = 0;
    const raf = window.requestAnimationFrame.bind(window);
    Object.defineProperty(window, '__gsBase', { value: names, enumerable: false });
    Object.defineProperty(window, '__gsFrames', { get: () => frames, enumerable: false });
    w.requestAnimationFrame = (cb: FrameRequestCallback): number => { frames++; return raf(cb); };
  });
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByText(/^OUT 0 /).waitFor({ timeout: 10000 });
  if (opts.graphs !== false) {
    await page.waitForFunction(() => {
      const e = document.querySelector('.tb-widget');
      return e !== null && customElements.get(e.localName) !== undefined;
    }, undefined, { timeout: 10000 });
  }
  return out;
}

/** Runs Trebol code in the app (its Code field and Run button); what it gave, as JSON. An error throws. */
export async function run(page: Page, code: string): Promise<unknown> {
  const out = page.getByText(/^(OUT|ERR) \d+ /);
  const before = Number(/^(?:OUT|ERR) (\d+) /.exec(await out.innerText())![1]);
  await page.getByLabel('Code', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const re = new RegExp(`^(OUT|ERR) ${before + 1} `);
  await page.getByText(re).waitFor({ timeout: 20000 });
  const text = await page.getByText(re).innerText();
  const m = /^(OUT|ERR) \d+ ([\s\S]*)$/.exec(text)!;
  if (m[1] === 'ERR') throw new Error(`${code}: ${m[2]}`);
  try { return JSON.parse(m[2]!); } catch { return m[2]; }
}

export async function until<T>(what: () => Promise<T | undefined | null | false>, ms = 5000, why = 'timed out waiting'): Promise<T> {
  const end = Date.now() + ms;
  let last: T | undefined | null | false;
  while (Date.now() < end) {
    last = await what();
    if (last) return last;
    await new Promise(r => setTimeout(r, 50));
  }
  assert.fail(`${why} (last: ${JSON.stringify(last)})`);
}

export type Pos = [unknown, number, number, boolean];

/** The positions facet as the app reads it. */
export const positions = async (page: Page, face = 'g'): Promise<Pos[] | null> =>
  (await run(page, `${face}/positions`)) as Pos[] | null;

/** Waits until the graph has set positions for `n` nodes and they stay as they are for a while. */
export async function settled(page: Page, n: number, face = 'g', ms = 10000): Promise<Pos[]> {
  const end = Date.now() + ms;
  let last = '';
  while (Date.now() < end) {
    const p = await positions(page, face);
    const s = JSON.stringify(p);
    if (Array.isArray(p) && p.length === n && s === last) return p;
    last = s;
    await page.waitForTimeout(400);
  }
  assert.fail(`the graph ${face} never came to rest with ${n} nodes: ${last}`);
}

export const posOf = (ps: Pos[], id: unknown): Pos | undefined => ps.find(p => JSON.stringify(p[0]) === JSON.stringify(id));

/** A block of positions written for the app, each [id x y pinned]. */
export const place = (ps: Pos[]): string =>
  `collect [foreach p [${ps.map(p => `[${JSON.stringify(p[0])} ${p[1]} ${p[2]} ${p[3]}]`).join(' ')}] [keep/only reduce p]]`;

// ---------- pixels ----------

export type Spot = {
  hue: string; n: number; x: number; y: number; w: number; h: number;
  minx: number; maxx: number; miny: number; maxy: number; rgb: [number, number, number]; pts: Array<[number, number]>;
};
export type Shot = { spots: Spot[]; box: { x: number; y: number; width: number; height: number }; png: string };

let decoder: Page | undefined;
/** A blank page that reads PNGs, away from the app's own page and its rules. */
export async function useDecoder(browser: Browser): Promise<void> { decoder = await browser.newPage(); }

/**
 * The colored blobs of a PNG (8-connected pixels of one hue family, saturated enough to be a label's or a type's
 * color, not text, background or the quiet color), in page coordinates of `box`; `scale` is image pixels per CSS
 * pixel.
 */
export async function spotsOf(png: string, box: Shot['box'], scale = 1): Promise<Spot[]> {
  const raw = await decoder!.evaluate(async (b64: string) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const W = c.width, H = c.height;
    const hueOf = (i: number): string | null => {
      const r = d[i]!, g = d[i + 1]!, b = d[i + 2]!;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      if (max - min < 60) return null;
      let h: number;
      if (max === r) h = ((g - b) / (max - min)) * 60;
      else if (max === g) h = (2 + (b - r) / (max - min)) * 60;
      else h = (4 + (r - g) / (max - min)) * 60;
      if (h < 0) h += 360;
      if (h < 15 || h >= 335) return 'red';
      if (h < 45) return 'orange';
      if (h < 75) return 'yellow';
      if (h < 160) return 'green';
      if (h < 200) return 'teal';
      if (h < 255) return 'blue';
      return 'purple';
    };
    const hues: (string | null)[] = new Array(W * H);
    for (let p = 0; p < W * H; p++) hues[p] = hueOf(p * 4);
    const seen = new Uint8Array(W * H);
    const out: unknown[] = [];
    for (let p = 0; p < W * H; p++) {
      const hue = hues[p];
      if (!hue || seen[p]) continue;
      const stack = [p];
      seen[p] = 1;
      let n = 0, sx = 0, sy = 0, minx = W, maxx = 0, miny = H, maxy = 0, r = 0, g = 0, b = 0;
      const pts: Array<[number, number]> = [];
      while (stack.length > 0) {
        const q = stack.pop()!;
        const x = q % W, y = (q - x) / W;
        n++; sx += x; sy += y;
        r += d[q * 4]!; g += d[q * 4 + 1]!; b += d[q * 4 + 2]!;
        if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
        pts.push([x, y]);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const o = ny * W + nx;
          if (!seen[o] && hues[o] === hue) { seen[o] = 1; stack.push(o); }
        }
      }
      if (n < 15) continue;
      const step = Math.max(1, Math.floor(pts.length / 400));
      out.push({ hue, n, x: sx / n, y: sy / n, minx, maxx, miny, maxy, rgb: [r / n, g / n, b / n], pts: pts.filter((_, i) => i % step === 0) });
    }
    return { out, W, H };
  }, png);
  const k = 1 / scale;
  return (raw.out as Spot[]).map(s => ({
    ...s,
    x: box.x + s.x * k, y: box.y + s.y * k,
    minx: box.x + s.minx * k, maxx: box.x + s.maxx * k, miny: box.y + s.miny * k, maxy: box.y + s.maxy * k,
    w: (s.maxx - s.minx + 1) * k, h: (s.maxy - s.miny + 1) * k,
    pts: s.pts.map(([x, y]) => [box.x + x * k, box.y + y * k] as [number, number]),
  }));
}

/** What the graph face shows now: its blobs of color, in page coordinates. */
export async function shot(el: Locator): Promise<Shot> {
  const box = (await el.boundingBox())!;
  const png = (await el.screenshot({ scale: 'css' })).toString('base64');
  return { spots: await spotsOf(png, box), box, png };
}

/**
 * Counts in a box of the shot (page coordinates): `ink`, pixels far from the background (sampled at the box's
 * corner of the face); `sat`, the mean saturation of the colored ones; `colored`, how many of them there are.
 */
export async function inkIn(s: Shot, area: { x: number; y: number; w: number; h: number }): Promise<{ ink: number; sat: number; colored: number }> {
  return decoder!.evaluate(async ([b64, a]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const at = (x: number, y: number): number => (y * c.width + x) * 4;
    const bg = [d[at(2, 2)]!, d[at(2, 2) + 1]!, d[at(2, 2) + 2]!];
    let ink = 0, colored = 0, sat = 0;
    for (let y = Math.max(0, Math.round(a.y)); y < Math.min(c.height, Math.round(a.y + a.h)); y++) {
      for (let x = Math.max(0, Math.round(a.x)); x < Math.min(c.width, Math.round(a.x + a.w)); x++) {
        const i = at(x, y);
        const r = d[i]!, g = d[i + 1]!, b = d[i + 2]!;
        if (Math.abs(r - bg[0]!) + Math.abs(g - bg[1]!) + Math.abs(b - bg[2]!) > 90) ink++;
        const s = Math.max(r, g, b) - Math.min(r, g, b);
        if (s >= 30) { colored++; sat += s; }
      }
    }
    return { ink, sat: colored > 0 ? sat / colored : 0, colored };
  }, [s.png, { x: area.x - s.box.x, y: area.y - s.box.y, w: area.w, h: area.h }] as const);
}

export const ofHue = (s: Shot, hue: string): Spot[] => s.spots.filter(p => p.hue === hue);

/** The one blob of a hue big enough to be a node; fails when there is none or more than one. */
export function node(s: Shot, hue: string): Spot {
  const all = ofHue(s, hue).filter(p => p.w >= 4 && p.h >= 4 && Math.abs(p.w - p.h) <= Math.max(3, p.w * 0.35));
  assert.equal(all.length, 1, `one ${hue} node on the screen, not ${all.length}: ${JSON.stringify(s.spots.map(p => [p.hue, Math.round(p.x), Math.round(p.y), Math.round(p.w), Math.round(p.h)]))}`);
  return all[0]!;
}

export const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/** The pixel of the blobs of a hue nearest to a point. */
export function nearestOf(s: Shot, hue: string, p: { x: number; y: number }): { x: number; y: number } {
  let best: { x: number; y: number } | undefined;
  for (const sp of ofHue(s, hue)) for (const [x, y] of sp.pts) if (!best || dist({ x, y }, p) < dist(best, p)) best = { x, y };
  assert.ok(best, `no ${hue} on the screen`);
  return best!;
}

/** The pixel of a blob farthest from every one of the points. */
export function farthestOf(sp: Spot, from: Array<{ x: number; y: number }>): { x: number; y: number } {
  let best = { x: sp.x, y: sp.y }, bestD = -1;
  for (const [x, y] of sp.pts) {
    const dd = Math.min(...from.map(f => dist({ x, y }, f)));
    if (dd > bestD) { bestD = dd; best = { x, y }; }
  }
  return best;
}

/** Every element of the page with aria-live, closed shadow roots too, and the text in it. */
export async function liveText(page: Page): Promise<string> {
  const cdp = await page.context().newCDPSession(page);
  type N = { nodeType: number; nodeValue?: string; attributes?: string[]; children?: N[]; shadowRoots?: N[]; contentDocument?: N };
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }) as { root: N };
  const texts: string[] = [];
  const textOf = (n: N): string => (n.nodeType === 3 ? n.nodeValue ?? '' : '') +
    [...(n.shadowRoots ?? []), ...(n.children ?? [])].map(textOf).join(' ');
  const walk = (n: N): void => {
    const a = n.attributes ?? [];
    const attrs: Record<string, string> = {};
    for (let i = 0; i + 1 < a.length; i += 2) attrs[a[i]!] = a[i + 1]!;
    if ((attrs['aria-live'] && attrs['aria-live'] !== 'off') || ['status', 'log', 'alert'].includes(attrs.role ?? '')) texts.push(textOf(n));
    for (const k of [...(n.shadowRoots ?? []), ...(n.children ?? []), ...(n.contentDocument ? [n.contentDocument] : [])]) walk(k);
  };
  walk(root);
  await cdp.detach();
  return texts.join(' | ');
}

/** How many animation frames the page asked for so far, and how long its main thread worked (seconds). */
const perf = new WeakMap<Page, CDPSession>();
export async function cost(page: Page): Promise<{ frames: number; busy: number }> {
  const frames = await page.evaluate(() => (window as unknown as { __gsFrames: number }).__gsFrames);
  let cdp = perf.get(page);
  if (!cdp) {
    cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    perf.set(page, cdp);
  }
  const { metrics } = await cdp.send('Performance.getMetrics') as { metrics: Array<{ name: string; value: number }> };
  return { frames, busy: metrics.find(m => m.name === 'TaskDuration')?.value ?? 0 };
}

/** Is the focus in the given element (or in its shadow root)? */
export const focusIn = (el: Locator): Promise<boolean> => el.evaluate(e => {
  const a: Element | null = document.activeElement;
  return a !== null && (a === e || e.contains(a) || (e.shadowRoot?.contains(a) ?? false));
});
