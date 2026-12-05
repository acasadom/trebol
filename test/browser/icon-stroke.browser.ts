// stroke light|normal|heavy: the line of an icon is the theme's own times a step, never above the ceiling that
// keeps a small icon open. Checked with the real theme in headless Chromium, in every icon style, by the
// stroke-width the browser computes: on the icon of a tile, its mark, a button, and under a container.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { DEFAULT_THEME, THEME_WORDS, themeCss, type ThemeParams } from '../../src/host/theme.ts';

const SVG = '<svg class="tb-icon" viewBox="0 0 24 24"><path d="M3 12h18"/></svg>';
const PAGE = `
<div class="tb-tile" id="plain">${SVG}</div>
<div class="tb-tile tb-stroke-light" id="light">${SVG}</div>
<div class="tb-tile tb-stroke-heavy" id="heavy">${SVG}<span class="tb-tile-mark">${SVG}</span></div>
<div class="tb-button tb-stroke-heavy" id="button">${SVG}</div>
<div class="tb-panel tb-stroke-heavy" id="group"><div class="tb-tile" id="inherits">${SVG}</div><div class="tb-tile tb-stroke-normal" id="own">${SVG}</div></div>`;

const LINE = { fine: 1.5, round: 2, sharp: 2, bold: 2.75 } as const;
const CEILING = 3.25;

let browser: Browser;
let page: Page;

before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

after(async () => {
  await browser?.close();
});

/** The stroke-width the browser computes for the icon(s) under a selector (it says `calc(3px)` for a number). */
const widths = (where: string): Promise<number[]> => page.$$eval(`${where} .tb-icon`, es => es.map(e => parseFloat(/[\d.]+/.exec(getComputedStyle(e).strokeWidth)![0])));
const near = (a: number[], b: number): void => assert.ok(a.every(x => Math.abs(x - b) < 0.01), `${a} is not ${b}`);

for (const icons of THEME_WORDS.icons as readonly ThemeParams['icons'][]) {
  test(`the line of an icon is the theme's times its step, with a ceiling (${icons})`, async () => {
    await page.setContent(`<style>${themeCss({ ...DEFAULT_THEME, icons })}</style>${PAGE}`);
    const line = LINE[icons];
    near(await widths('#plain'), line);
    near(await widths('#light'), line * 0.7);
    near(await widths('#heavy'), Math.min(line * 1.5, CEILING));
    near(await widths('#button'), Math.min(line * 1.5, CEILING));
    near(await widths('#inherits'), Math.min(line * 1.5, CEILING));
    near(await widths('#own'), line);
    assert.ok(Math.min(line * 1.5, CEILING) > line, 'heavy is heavier than normal');
  });
}
