// The edges of what a widget shares with its element, in a built app in headless Chromium: a handler that puts
// back an old value, facets spelled in camelCase, facets that would run script, methods act may not reach, a
// failing read in the queue of events, the element's own menu event, and what act gives for answers JSON
// cannot carry or promises that reject.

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
  for (const f of ['app.trb', 'edge-el.js']) {
    await copyFile(new URL(`../fixtures/widget-edges/${f}`, import.meta.url), join(src, f));
  }
  await buildApp(src, join(dir, 'site'));
  dev = await startDev({ root: join(dir, 'site'), port: 0 });
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`http://localhost:${dev.port}/`);
  await page.getByText('LOG []').waitFor({ timeout: 5000 });
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const text = (prefix: string): Promise<string> => page.getByText(new RegExp(`^(${prefix}) `)).first().innerText();
const click = async (name: string): Promise<void> => {
  if (name.startsWith('Act ') || name.startsWith('Show ')) {
    // OUT starts again from a known text, so a result is never one left by the step before
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.getByText('OUT reset', { exact: true }).waitFor();
  }
  await page.getByRole('button', { name, exact: true }).click();
};
const onProbe = (code: string): Promise<unknown> => page.evaluate(code);

async function until(what: () => Promise<boolean>, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await what()) return;
    await page.waitForTimeout(20);
  }
  assert.fail('timed out waiting');
}
async function logHas(part: string): Promise<string> {
  let last = '';
  await until(async () => (last = await text('LOG')).includes(part)).catch(() => assert.fail(`log never had ${part}: ${last}`));
  return last;
}
async function outIs(re: RegExp): Promise<string> {
  let last = '';
  await until(async () => re.test(last = await text('OUT|ERR'))).catch(() => assert.fail(`OUT never matched ${re}: ${last}`));
  return last;
}
const openMenus = (): Promise<string[]> => page.evaluate(() =>
  [...document.querySelectorAll('[role=menu]')].filter(m => (m as HTMLElement).matches(':popover-open'))
    .map(m => (m as HTMLElement).innerText.trim()));

test('a handler that puts back the value it had before gives it to the element again', async () => {
  await click('Start');
  await until(async () => (await onProbe('probe().value')) === 'ok');
  await onProbe('probe().personValue("bad")');
  await logHas('[change "bad"]');
  await until(async () => (await onProbe('probe().value')) === 'ok').catch(() =>
    assert.fail('the element kept the value the handler refused'));
});

test('a facet spelled in camelCase is set and read back by that spelling', async () => {
  await click('Ids');
  await until(async () => JSON.stringify(await onProbe('edgeLog.ids.at(-1)')) === '[1,2]');
  await onProbe('probe().personPick([3])');
  await click('Show ids');
  await outIs(/^OUT \[3\]$/);
});

test('a facet whose value would run script is not set on the element', async () => {
  await click('Src');
  await page.waitForTimeout(200);
  assert.deepEqual(await onProbe('edgeLog.src.filter(v => typeof v === "string")'), []);
});

test('ui-act called directly with a method the style does not name is an error, and nothing runs', async () => {
  await click('Act direct');
  await outIs(/^ERR /);
  await click('Act unlisted direct');
  await outIs(/^ERR /);
  assert.equal(await page.locator('#planted').count(), 0);
  assert.notEqual(await onProbe('probe().value'), 'x');
});

test('a method every element has is not reached by act even when the style names it', async () => {
  await click('Act html');
  await outIs(/^ERR /);
  assert.equal(await page.locator('#planted').count(), 0);
});

test('act calls the method by the spelling actions: gives it', async () => {
  await click('Act Fit2');
  await outIs(/^OUT "fitted"$/);
});

test('a facet that fails to read does not stop the events after it, nor leave a promise unhandled', async () => {
  const before = errors.length;
  await onProbe('probe().failNextRead()');
  await onProbe('probe().dispatchEvent(new CustomEvent("ping", {detail: "after"}))');
  await logHas('[ping "after"]');
  await page.waitForTimeout(100);
  assert.deepEqual(errors.slice(before), []);
});

test("a long handler makes the widget's later events wait for it", async () => {
  await onProbe('probe().dispatchEvent(new CustomEvent("slow")); probe().dispatchEvent(new CustomEvent("ping", {detail: "late"}))');
  const log = await logHas('[ping "late"]');
  assert.ok(log.indexOf('slow') < log.indexOf('[ping "late"]'), log);
});

test('each change gives on-change the value and the facets the element had when it sent it', async () => {
  await onProbe('pair().send(["A", 10], ["B", 20])');
  let log = await logHas('[pair "B" 20]');
  assert.match(log, /\[pair "A" 10\] \[pair "B" 20\]/);
  // also while the handler of an earlier change is still waiting
  await onProbe('pair().send(["slow", 1], ["C", 30], ["D", 40])');
  log = await logHas('[pair "D" 40]');
  assert.match(log, /\[pair "slow" 1\] \[pair "C" 30\] \[pair "D" 40\]/);
});

/** Waits until Trebol's pair face and its element both hold `value` and `picked`. */
async function pairIs(value: string, picked: number): Promise<void> {
  const want = `OUT [${JSON.stringify(value)} ${picked}]`;
  let last = '';
  await until(async () => {
    await click('Pair state');
    last = `${await text('OUT|ERR')} / element ${JSON.stringify(await onProbe('[pair().value, pair().picked]'))}`;
    return last === `${want} / element ${JSON.stringify([value, picked])}`;
  }, 5000).catch(() => assert.fail(`pair never held ${value} ${picked} on both sides: ${last}`));
}
const writes = (): Promise<unknown> => onProbe('pair().writes.splice(0)');

test('a handler that writes back while later changes wait: Trebol and the element end the same, with the last change', async () => {
  await onProbe('pair().send(["start", 0])');
  await pairIs('start', 0);
  // a facet written at once, while a later change waits
  await writes();
  await onProbe('pair().send(["A", 10], ["B", 20])');
  await logHas('[pair "B" 20]');
  await pairIs('B', 20);
  // the value is never set back to an older one while the later change waits
  assert.ok(!JSON.stringify(await writes()).includes('"value","A"'), 'value A was set back on the element');
  // the value written at once
  await onProbe('pair().send(["V", 1], ["W", 2])');
  await logHas('[pair "W" 2]');
  await pairIs('W', 2);
  // a facet written after a wait, while a later change waits
  await onProbe('pair().send(["late", 1], ["E", 5])');
  await logHas('[pair "E" 5]');
  await pairIs('E', 5);
  // the value written after a wait, while a later change waits
  await onProbe('pair().send(["Vlate", 1], ["X", 6])');
  await logHas('[pair "X" 6]');
  await pairIs('X', 6);
  // with no later change, the facet written reaches the element
  await onProbe('pair().send(["solo", 1])');
  await logHas('[pair "solo" 1]');
  await pairIs('solo', 55);
  assert.deepEqual(errors, []);
});

test("a right click on an element that sends its own menu opens one menu, the element's", async () => {
  await page.locator('edge-probe').click({ button: 'right' });
  await until(async () => (await openMenus()).length >= 1);
  await page.waitForTimeout(200);
  assert.deepEqual(await openMenus(), ['Open']);
  await page.getByRole('menuitem', { name: 'Open' }).click();
  await logHas('[menu #(id: 5)]');
});

test('act gives none for a method that answers nothing', async () => {
  await click('Act none');
  await outIs(/^OUT none$/);
});

test('act on an integer past 2^53 gives it with every digit', async () => {
  await click('Act big');
  await outIs(/^OUT 9007199254740993$/);
});

test('act on an answer JSON cannot carry is an error that names the method', async () => {
  await click('Act loop');
  const out = await outIs(/^ERR /);
  assert.match(out, /Script error: act: loop/);
});

test('a promise that rejects is a script error, as a method that throws', async () => {
  await click('Act nope');
  const out = await outIs(/^ERR /);
  assert.match(out, /Script error: act: nope: rejected inside/);
});

test('no errors on the page but the ones the tests asked for', () => {
  assert.deepEqual(errors.filter(e => !/^Trebol: the widget/.test(e)), []);
});
