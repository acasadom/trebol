// Many faces that glide at once, in a column, a table and a tree: the page reads where they all stand before any
// of them moves, so it is laid out a few times, not once a face. In a built app in headless Chromium.

import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

let dir = '';
let dev: Dev;
let browser: Browser;
let page: Page;
const errors: string[] = [];

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  await copyFile(new URL('../fixtures/screens/motion-layout.trb', import.meta.url), join(src, 'app.trb'));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByText('Row 60', { exact: true }).nth(1).waitFor();
  await page.getByText('Note 60').waitFor();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** How many times the page is laid out from a click on `button` to the frame after. */
async function layoutsFor(button: string, shows: string): Promise<{ layouts: number; glides: number }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const count = async (): Promise<number> =>
    (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'LayoutCount')!.value;
  const before = await count();
  const glides = await page.evaluate(([button, shows]) => new Promise<number>(done => {
    Array.from(document.querySelectorAll('button')).find(b => b.textContent === button)!.click();
    const look = (): void => {
      if (!document.body.textContent!.includes(shows)) { requestAnimationFrame(look); return; }
      done(document.getAnimations().filter(a => String((a.effect as KeyframeEffect).getKeyframes()[0]?.transform ?? '').startsWith('translate')).length);
    };
    requestAnimationFrame(look);
  }), [button, shows] as const);
  const layouts = (await count()) - before;
  await cdp.detach();
  return { layouts, glides };
}

for (const [button, shows] of [['Note on top', 'Top note'], ['Row on top', 'Top row'], ['File on top', 'Top file']] as const) {
  test(`${button}: the faces below glide, and the page is laid out a few times, not once a face`, async () => {
    const { layouts, glides } = await layoutsFor(button, shows);
    assert.ok(glides >= 50, `glides ${glides}`);
    assert.ok(layouts <= 8, `layouts ${layouts}`);
  });
}

test('no errors on the page', () => assert.deepEqual(errors, []));
