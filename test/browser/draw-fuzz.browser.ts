// The draw fuzz in headless Chromium: random draw blocks (test/draw-fuzz-gen.ts) and pictures part of the way
// between two of the same shape, put in a page as SVG. Chromium reports every attribute it cannot take (a
// negative radius, a number it cannot read) on the console: there must be none, and every shape must measure.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { load, type BlockCell } from '../../src/core/index.ts';
import { drawSvg, type El } from '../../src/host/draw.ts';
import { tweenTo, tweenAt } from '../../src/host/draw-tween.ts';
import { rng, Writer } from '../draw-fuzz-gen.ts';

let browser: Browser;
let page: Page;
const errors: string[] = [];

before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
  // every picture a block draws is the same small one: no network
  await page.route('**/*', r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' }));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
});

after(async () => {
  await browser?.close();
});

const b = (src: string): BlockCell => load(`[${src}]`).s.data[0] as BlockCell;
const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function markup(e: El): string {
  const attrs = Object.entries(e.attrs).map(([k, v]) => ` ${k}="${escape(v)}"`).join('');
  return `<${e.tag}${attrs}>${e.text !== undefined ? escape(e.text) : ''}${e.kids.map(markup).join('')}</${e.tag}>`;
}

/** Draws each picture in its own svg; what the console said, and which pictures have a shape that cannot be measured. */
async function show(pictures: Array<{ what: string; els: El[] }>): Promise<{ said: string[]; unmeasured: string[] }> {
  errors.length = 0;
  const body = pictures.map((p, k) => `<svg id="p${k}" width="120" height="80" viewBox="0 0 120 80">${p.els.map(markup).join('')}</svg>`).join('');
  await page.setContent(`<!DOCTYPE html><html><body>${body}</body></html>`);
  const bad: number[] = await page.evaluate(() => {
    const out: number[] = [];
    document.querySelectorAll('svg[id]').forEach((svg, k) => {
      for (const el of svg.querySelectorAll('polyline, polygon, rect, circle, ellipse, path, text, image')) {
        const r = (el as SVGGraphicsElement).getBBox();
        if (![r.x, r.y, r.width, r.height].every(Number.isFinite)) {
          out.push(k);
          break;
        }
      }
    });
    return out;
  });
  return { said: [...errors], unmeasured: bad.map(k => pictures[k]!.what) };
}

test('the console reports a picture SVG cannot take: the check below sees what it is for', async () => {
  const { said } = await show([{ what: 'control', els: [{ tag: 'ellipse', attrs: { cx: '5', cy: '5', rx: '-3', ry: '2' }, kids: [] }] }]);
  assert.ok(said.some(s => /rx/.test(s)), `nothing said: ${said.join('\n')}`);
});

test('random draw blocks, and pictures on the way between two of one shape, are SVG Chromium takes whole', async () => {
  for (let round = 0; round < 6; round++) {
    const pictures: Array<{ what: string; els: El[] }> = [];
    for (let k = round * 250; k < (round + 1) * 250; k++) {
      const one = new Writer(rng(50000 + k), rng(60000 + k)).block();
      const from = drawSvg(b(one), { x: [1, 2, 0.5][k % 3]!, y: 1, view: [120, 80] });
      pictures.push({ what: one, els: from.kids });
      const two = new Writer(rng(50000 + k), rng(70000 + k)).block();
      const to = drawSvg(b(two));
      if (from.error !== null || to.error !== null) continue;
      const t = tweenTo(b(one), drawSvg(b(one)).kids, b(two), { x: 1, y: 1 });
      if (t !== null) pictures.push({ what: `${one}\n-> ${two} at 0.5`, els: tweenAt(t, 0.5).els });
    }
    const { said, unmeasured } = await show(pictures);
    assert.deepEqual(said, [], said.slice(0, 5).join('\n'));
    assert.deepEqual(unmeasured, [], unmeasured.slice(0, 3).join('\n\n'));
  }
});
