// A readonly field still takes the focus, so it must show where the focus is (WCAG 2.4.7), in every look,
// in a built app in headless Chromium: the pixels around the field change when it is focused.

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { buildApp } from '../../tools/bundle.ts';
import { startDev, type Dev } from '../../tools/dev.ts';
import { LOOKS } from '../../src/host/theme.ts';

let dir = '';
let dev: Dev;
let browser: Browser;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-readonly-focus-'));
  const app = await readFile(new URL('../fixtures/screens/readonly-focus.trb', import.meta.url), 'utf8');
  for (const look of Object.keys(LOOKS)) {
    const src = join(dir, 'src', look);
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'app.trb'), app.replace('LOOK', look));
    await buildApp(src, join(dir, 'site', look));
  }
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

for (const look of Object.keys(LOOKS)) {
  test(`a focused readonly field looks focused in ${look}`, async () => {
    const page = await browser.newPage();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`http://localhost:${dev.port}/${look}/`);
    const input = page.locator('input.tb-input[readonly]');
    await input.waitFor({ timeout: 5000 });
    const box = (await input.boundingBox())!;
    const clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 };
    await page.locator('input.tb-input:not([readonly])').focus();
    await page.waitForTimeout(300);
    const before = await page.screenshot({ clip, animations: 'disabled' });
    await page.keyboard.press('Tab');
    assert.equal(await input.evaluate(e => e === document.activeElement), true);
    await page.waitForTimeout(300);
    const after = await page.screenshot({ clip, animations: 'disabled' });
    assert.notDeepEqual(after, before);
    await page.close();
  });
}
