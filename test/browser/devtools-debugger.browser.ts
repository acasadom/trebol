// The Debugger tab of the dev tools, in headless Chromium against a real `trebol dev` server: a breakpoint in
// the program stops the whole page, the tab shows the call and its words, and Over, Into and Continue go on.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { startDev, type Dev } from '../../tools/dev.ts';

const APP = `Trebol [title: "Debug"]

add: func [a b] [
    c: a + b
    c * 2
]

total: add 2 3
view [text form total]
`;

let dir = '';
let dev: Dev;
let browser: Browser;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-debugger-'));
  await writeFile(join(dir, 'app.trb'), APP);
  dev = await startDev({ root: dir, port: 0 });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** Opens the page with a breakpoint on a line of app.trb already set, as live reload keeps them. */
async function open(line: number): Promise<Page> {
  const page = await browser.newPage();
  const origin = `http://localhost:${dev.port}`;
  await page.addInitScript(([key, file, n]) => {
    sessionStorage.setItem(key as string, JSON.stringify({ [file as string]: [n] }));
  }, ['trebol-dev-breaks', `${origin}/app.trb`, line]);
  await page.goto(`${origin}/`);
  return page;
}

test('a breakpoint stops the page; the tab shows the call, its words, and the steps go on', async () => {
  const page = await open(4);
  const status = page.locator('.tb-dev-status');
  await page.waitForSelector('.tb-dev-here');
  assert.equal(await page.locator('.tb-dev-debugger').isVisible(), true);
  assert.match(await status.innerText(), /breakpoint/);
  assert.equal(await page.locator('.tb-dev-here code').innerText(), '    c: a + b');
  assert.match(await page.locator('.tb-dev-stack').innerText(), /add\s+app\.trb:4/);
  assert.match(await page.locator('.tb-dev-stack').innerText(), /\(script\)\s+app\.trb:8/);
  const words = await page.locator('.tb-dev-words').innerText();
  assert.match(words, /Locals/);
  assert.match(words, /a\s+2/);
  assert.match(words, /b\s+3/);

  await page.fill('.tb-dev-eval-in', 'a * b');
  await page.press('.tb-dev-eval-in', 'Enter');
  assert.match(await page.locator('.tb-dev-eval-out').innerText(), /== 6/);

  await page.getByRole('button', { name: 'Over' }).click();
  await page.waitForFunction(() => document.querySelector('.tb-dev-here code')?.textContent?.includes('c * 2'));
  // c is set with no /local: it is a global, and the call's words show it under Globals
  assert.doesNotMatch(await page.locator('.tb-dev-words').innerText(), /Locals[\s\S]*\bc\b[\s\S]*Globals/);
  await page.locator('.tb-dev-globals summary').click();
  assert.match(await page.locator('.tb-dev-globals').innerText(), /\bc\s+5/);

  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForFunction(() => document.querySelector('.tb-dev-status')?.textContent === 'Running.');
  await page.waitForFunction(() => document.body.textContent?.includes('10'));
  await page.close();
});

test('a breakpoint is set and cleared from the line number', async () => {
  const page = await open(1);
  await page.keyboard.press('Control+Backquote');
  await page.getByRole('tab', { name: 'Debugger' }).click();
  const gutter = page.locator('.tb-dev-line', { hasText: /^8$/ });
  await gutter.waitFor();
  await gutter.click();
  assert.equal(await gutter.getAttribute('aria-pressed'), 'true');
  const stored = await page.evaluate(() => sessionStorage.getItem('trebol-dev-breaks'));
  assert.match(stored ?? '', /app\.trb":\[1,8\]/);
  await gutter.click();
  assert.equal(await gutter.getAttribute('aria-pressed'), 'false');
  await page.close();
});
