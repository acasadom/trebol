// The draw fuzz in headless Chromium: random draw blocks (test/draw-fuzz-gen.ts) and pictures part of the way
// between two of the same shape, put in a page as SVG. Chromium reports every attribute it cannot take (a
// negative radius, a number it cannot read) on the console: there must be none.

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

/** Draws each picture in its own svg and gives what the console said. */
async function show(pictures: Array<{ what: string; els: El[] }>): Promise<string[]> {
  errors.length = 0;
  const body = pictures.map(p => `<svg width="120" height="80" viewBox="0 0 120 80">${p.els.map(markup).join('')}</svg>`).join('');
  await page.setContent(`<!DOCTYPE html><html><body>${body}</body></html>`);
  // a frame for Chromium to lay out and paint what it was given
  await page.evaluate(() => new Promise(requestAnimationFrame));
  return [...errors];
}

test('the console reports a picture SVG cannot take: the check below sees what it is for', async () => {
  const said = await show([{ what: 'control', els: [{ tag: 'ellipse', attrs: { cx: '5', cy: '5', rx: '-3', ry: '2' }, kids: [] }] }]);
  assert.ok(said.some(s => /rx/.test(s)), `nothing said: ${said.join('\n')}`);
});

test('random draw blocks, and pictures on the way between two of one shape, are SVG Chromium takes whole', async () => {
  for (let round = 0; round < 6; round++) {
    const pictures: Array<{ what: string; els: El[] }> = [];
    for (let k = round * 250; k < (round + 1) * 250; k++) {
      const one = new Writer(rng(50000 + k), rng(60000 + k)).block();
      // each picture its own ids, as each canvas of a page has: a url(#id) never finds another picture's defs
      const from = drawSvg(b(one), { x: [1, 2, 0.5][k % 3]!, y: 1, view: [120, 80] }, `p${k}`);
      pictures.push({ what: one, els: from.kids });
      const two = new Writer(rng(50000 + k), rng(70000 + k)).block();
      const to = drawSvg(b(two), { x: 1, y: 1 }, `q${k}`);
      if (from.error !== null || to.error !== null) continue;
      const t = tweenTo(b(one), drawSvg(b(one), { x: 1, y: 1 }, `q${k}`).kids, b(two), { x: 1, y: 1 }, `q${k}`);
      if (t !== null) pictures.push({ what: `${one}\n-> ${two} at 0.5`, els: tweenAt(t, 0.5).els });
    }
    const said = await show(pictures);
    if (said.length > 0) {
      // which picture it was: each drawn alone until one makes the console speak
      for (const p of pictures) {
        const alone = await show([p]);
        if (alone.length > 0) assert.fail(`${p.what}\n${alone.join('\n')}`);
      }
    }
    assert.deepEqual(said, [], said.slice(0, 5).join('\n'));
  }
});
