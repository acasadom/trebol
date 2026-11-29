// A panel made of its style's layout: (a composed panel) is part of the panel it is in, not a card in a card. A
// whole view between the two, as the designer's preview or a device holds, starts afresh: there it is a card
// again. A view beside it, in the same panel, changes nothing. Checked with the real theme in headless Chromium,
// in every skin, by what is drawn: the composed panel's padding and border.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { DEFAULT_THEME, THEME_WORDS, themeCss, type Skin } from '../../src/host/theme.ts';

const PAGE = `
<div class="tb-panel" id="beside">
  <div class="tb-device"><div class="tb-view"><p>a device</p></div></div>
  <div class="tb-panel tb-composed"><p>beside the view</p></div>
</div>
<div class="tb-panel" id="preview">
  <main class="tb-view"><div class="tb-panel tb-composed"><p>in the preview</p></div></main>
</div>
<div class="tb-panel" id="inner">
  <main class="tb-view"><div class="tb-panel"><div class="tb-panel tb-composed"><p>in a panel of the preview</p></div></div></main>
</div>
<div class="tb-panel" id="alone"><div class="tb-panel tb-composed"><p>no view at all</p></div></div>
<main class="tb-view"><div class="tb-panel tb-composed" id="top"><p>in a view, in no panel</p></div></main>`;

let browser: Browser;
let page: Page;

before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});

after(async () => {
  await browser?.close();
});

/** Whether the composed panel under `where` is drawn as a card: a padding or a border of its own. */
const card = (where: string): Promise<boolean> => page.$eval(where, e => {
  const s = getComputedStyle(e);
  return parseFloat(s.paddingTop) > 0 || parseFloat(s.borderTopWidth) > 0;
});

for (const skin of THEME_WORDS.skin as readonly Skin[]) {
  test(`a composed panel is a card only where no panel holds it short of a view (${skin})`, async () => {
    await page.setContent(`<style>${themeCss({ ...DEFAULT_THEME, skin })}</style>${PAGE}`);
    assert.deepEqual({
      beside: await card('#beside > .tb-composed'),
      preview: await card('#preview .tb-composed'),
      inner: await card('#inner .tb-composed'),
      alone: await card('#alone .tb-composed'),
      top: await card('#top'),
    }, { beside: false, preview: true, inner: false, alone: false, top: true });
  });
}
