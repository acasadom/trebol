// A password field has an eye button that shows the text and hides it again, in a built app in headless
// Chromium: the input's type, the button's pressed state and its label, with or without an icon of its own.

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
  await copyFile(new URL('../fixtures/screens/password-reveal.trb', import.meta.url), join(src, 'app.trb'));
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByLabel('Password', { exact: true }).waitFor({ timeout: 5000 });
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

for (const name of ['Password', 'With icon']) {
  test(`the eye shows and hides what was typed (${name})`, async () => {
    const input = page.getByLabel(name, { exact: true });
    await input.fill('s3cret');
    const eye = input.locator('xpath=following-sibling::button');
    assert.equal(await input.getAttribute('type'), 'password');
    assert.equal(await eye.getAttribute('aria-label'), 'Show password');
    await eye.click();
    assert.equal(await input.getAttribute('type'), 'text');
    assert.equal(await input.inputValue(), 's3cret');
    assert.equal(await eye.getAttribute('aria-pressed'), 'true');
    assert.equal(await eye.getAttribute('aria-label'), 'Hide password');
    await eye.click();
    assert.equal(await input.getAttribute('type'), 'password');
    assert.equal(await eye.getAttribute('aria-pressed'), 'false');
    // the button sits inside the field's box, on its right
    const [a, b] = await Promise.all([input.boundingBox(), eye.boundingBox()]);
    assert.ok(b!.x + b!.width <= a!.x + a!.width + 1 && b!.x > a!.x + a!.width / 2, 'eye is inside the input, on the right');
  });
}

test('no errors on the page', () => assert.deepEqual(errors, []));
