// The host of `trebol/browser` as the package ships it (dist/lib/host/browser.js, built by tools/build.ts),
// in a real browser: it loads Inter from the package's one copy of the fonts, with no request failing.
//
// Needs Chromium: `npx playwright install chromium`.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { buildDist } from '../../tools/build.ts';
import { startDev, type Dev } from '../../tools/dev.ts';

let dir = '';
let dev: Dev;
let browser: Browser;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-lib-fonts-'));
  await buildDist(join(dir, 'dist'));
  await writeFile(join(dir, 'index.html'), `<!DOCTYPE html><html lang="en"><head><title>Lib</title>
<script type="module" src="/dist/lib/host/browser.js"></script></head>
<body><p style="font-family: Inter">Hello Ελλάδα Привет</p></body></html>`);
  dev = await startDev({ root: dir, port: 0 });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

test('the package keeps one copy of Inter, in dist/fonts', async () => {
  assert.ok((await readdir(join(dir, 'dist', 'fonts'))).includes('inter-latin.woff2'));
  assert.ok(!(await readdir(join(dir, 'dist', 'lib', 'host'))).includes('fonts'));
});

test('trebol/browser loads Inter from it, every request answered', async () => {
  const page = await browser.newPage();
  const fonts: { url: string; status: number }[] = [];
  const failed: string[] = [];
  page.on('response', r => { if (r.url().endsWith('.woff2')) fonts.push({ url: r.url(), status: r.status() }); });
  page.on('requestfailed', r => failed.push(r.url()));
  await page.goto(`http://localhost:${dev.port}/`);
  const loaded = await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 50));
    const faces = await document.fonts.load('16px Inter', 'Hello Ελλάδα Привет');
    return faces.length;
  });
  assert.deepEqual(failed, []);
  assert.ok(loaded >= 3, `faces loaded: ${loaded}`);
  assert.ok(fonts.length >= 3);
  for (const f of fonts) {
    assert.equal(f.status, 200, f.url);
    assert.match(new URL(f.url).pathname, /^\/dist\/fonts\/inter-[a-z-]+\.woff2$/);
  }
  await page.close();
});
