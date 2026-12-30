// What a widget shares with its element besides a value, in a built app in headless Chromium: the words an
// event carries, select and menu, the order of one widget's events, facets both ways, on-change only on a new
// value, and act.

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

const MAIN = 'spec-graph[title=main]';
const PLAIN = 'spec-graph[title=plain]';

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trebol-browser-'));
  const src = join(dir, 'src');
  await mkdir(src, { recursive: true });
  for (const f of ['app.trb', 'spec-el.js']) {
    await copyFile(new URL(`../fixtures/widget-spec/${f}`, import.meta.url), join(src, f));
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

const fire = (sel: string, name: string, detail?: unknown): Promise<void> =>
  page.evaluate(([s, n, d, has]) => {
    (window as unknown as { fire: (s: string, n: string, d?: unknown) => void }).fire(s as string, n as string, has ? d : undefined);
  }, [sel, name, detail, detail !== undefined] as const);

const text = async (prefix: string): Promise<string> => page.getByText(new RegExp(`^(${prefix}) `)).innerText();
const logText = (): Promise<string> => text('LOG');
const click = async (name: string): Promise<void> => {
  if (name.startsWith('Act ')) {
    // OUT starts again from a known text, so a result is never one left by the step before
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.getByText('OUT reset', { exact: true }).waitFor();
  }
  await page.getByRole('button', { name, exact: true }).click();
};

async function until(what: () => Promise<boolean>, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await what()) return;
    await page.waitForTimeout(20);
  }
  assert.fail('timed out waiting');
}
async function logHas(part: string, ms = 3000): Promise<string> {
  let last = '';
  try {
    await until(async () => (last = await logText()).includes(part), ms);
  } catch { assert.fail(`log never had ${part}: ${last}`); }
  return last;
}
async function outIs(re: RegExp, ms = 3000): Promise<string> {
  let last = '';
  try {
    await until(async () => re.test(last = await text('OUT|ERR')), ms);
  } catch { assert.fail(`OUT never matched ${re}: ${last}`); }
  return last;
}
const openMenus = (): Promise<string[]> => page.evaluate(() =>
  [...document.querySelectorAll('[role=menu]')].filter(m => (m as HTMLElement).matches(':popover-open') || (m as HTMLElement).offsetParent)
    .map(m => (m as HTMLElement).innerText.trim()));
async function closeMenus(): Promise<void> {
  await page.keyboard.press('Escape');
  await until(async () => (await openMenus()).length === 0).catch(() => {});
}

// ---------- event words ----------

test('an event with no detail runs its handler with event/detail none', async () => {
  await fire(MAIN, 'ping');
  await logHas('[ping none]');
});

test('a detail that is not an object is event/detail as it is: text, number, list', async () => {
  await fire(MAIN, 'ping', 'hi');
  await logHas('[ping "hi"]');
  await fire(MAIN, 'ping', 5);
  await logHas('[ping 5]');
  await fire(MAIN, 'ping', [1, 2]);
  await logHas('[ping [1 2]]');
});

test('an object detail gives its keys as words of event', async () => {
  await fire(MAIN, 'expand', { row: { id: 2 }, kind: 'node' });
  await logHas('[expand "node" #(id: 2)]');
});

test('keys named type and detail do not take the place of event/detail', async () => {
  await fire(MAIN, 'clash', { type: 'x', detail: 'y' });
  const log = await logHas('[clash ');
  assert.match(log, /\[clash clash "x" #\(type: "x" detail: "y"\)\]/, log);
});

test('keys that are not words are passed over; the others are words and the handler runs', async () => {
  await fire(MAIN, 'odd', { 'two words': 1, '1x': 2, 'a/b': 3, ok: 4 });
  const log = await logHas('[odd ');
  assert.match(log, /\[odd 4 1 /, log);
});

test("an event reaches only its own widget's handler", async () => {
  await fire(PLAIN, 'ping', 'from plain');
  const log = await logHas('[plain-ping "from plain"]');
  assert.ok(!log.includes('[ping "from plain"]'), log);
});

// ---------- select and menu ----------

test("select sets the face's selected to the row it carries and runs on-select with row", async () => {
  await fire(MAIN, 'select', { row: { id: 3 } });
  await logHas('[select #(id: 3)]');
});

test('select with no row key chooses all it carries; a text detail is chosen as it is', async () => {
  await fire(MAIN, 'select', { id: 4 });
  await logHas('[select #(id: 4)]');
  await fire(MAIN, 'select', 'n7');
  await logHas('[select "n7"]');
});

test('menu opens the face menu at x and y; an item runs on-menu with the row as selected', async () => {
  await fire(MAIN, 'menu', { row: { id: 5 }, x: 60, y: 70 });
  await until(async () => (await openMenus()).length === 1);
  const at = await page.evaluate(() => {
    const m = [...document.querySelectorAll('[role=menu]')].find(m => (m as HTMLElement).matches(':popover-open')) as HTMLElement;
    const r = m.getBoundingClientRect();
    return { x: r.left, y: r.top };
  });
  assert.ok(Math.abs(at.x - 60) <= 4 && Math.abs(at.y - 70) <= 4, JSON.stringify(at));
  await page.locator('[role=menuitem]', { hasText: 'Open' }).click();
  await logHas('[menu open #(id: 5)]');
  assert.deepEqual(await openMenus(), []);
});

test('menu with no x and y still opens the menu, with no error', async () => {
  const before = errors.length;
  await fire(MAIN, 'menu', { row: { id: 6 } });
  await until(async () => (await openMenus()).length === 1);
  await page.locator('[role=menuitem]', { hasText: 'Open' }).click();
  await logHas('[menu open #(id: 6)]');
  assert.equal(errors.length, before, errors.join('\n'));
});

test('menu on a face with no menu opens nothing and breaks nothing', async () => {
  const before = errors.length;
  await fire(PLAIN, 'menu', { row: { id: 1 }, x: 10, y: 10 });
  await page.waitForTimeout(200);
  assert.deepEqual(await openMenus(), []);
  assert.equal(errors.length, before, errors.join('\n'));
});

test('select then menu sent at once: the menu on-select gave is the one that opens', async () => {
  await page.evaluate(([s]) => {
    const el = document.querySelector(s as string)!;
    el.dispatchEvent(new CustomEvent('select', { detail: { row: { id: 8, kind: 'edge' } } }));
    el.dispatchEvent(new CustomEvent('menu', { detail: { row: { id: 8, kind: 'edge' }, x: 30, y: 30 } }));
  }, [MAIN]);
  await until(async () => (await openMenus()).length === 1);
  assert.deepEqual(await openMenus(), ['Cut']);
  await page.locator('[role=menuitem]', { hasText: 'Cut' }).click();
  await logHas('[menu cut #(id: 8 kind: "edge")]');
  // and a node gives the other menu back
  await page.evaluate(([s]) => {
    const el = document.querySelector(s as string)!;
    el.dispatchEvent(new CustomEvent('select', { detail: { row: { id: 9, kind: 'node' } } }));
    el.dispatchEvent(new CustomEvent('menu', { detail: { row: { id: 9, kind: 'node' }, x: 30, y: 30 } }));
  }, [MAIN]);
  await until(async () => (await openMenus()).length === 1);
  assert.deepEqual(await openMenus(), ['Open']);
  await closeMenus();
});

test('a right click on the element opens the face menu once, not a second time', async () => {
  await page.locator(MAIN).click({ button: 'right' });
  await until(async () => (await openMenus()).length >= 1);
  await page.waitForTimeout(200);
  assert.equal((await openMenus()).length, 1);
  assert.equal(await page.locator('[role=menu]:popover-open').count(), 1);
  await closeMenus();
});

test('many events sent in one burst are handled in the order they were sent', async () => {
  await page.evaluate(([s]) => {
    const el = document.querySelector(s as string)!;
    for (let i = 0; i < 50; i++) el.dispatchEvent(new CustomEvent('tick', { detail: i }));
  }, [MAIN]);
  const want = `TICKS [${Array.from({ length: 50 }, (_, i) => i).join(' ')}]`;
  let last = '';
  await until(async () => (last = await text('OTHER|TICKS')) === want).catch(() => assert.fail(last));
});

// ---------- facets ----------

const zoomSets = (): Promise<unknown[]> => page.evaluate(() => (window as unknown as { specLog: { zoomSets: unknown[] } }).specLog.zoomSets);

test('a facet set by the program reaches the element, once per change', async () => {
  const before = (await zoomSets()).length;
  await click('Zoom 7');
  await until(async () => (await zoomSets()).at(-1) === 7);
  await click('Touch other');
  await page.getByText('OTHER touched').waitFor();
  await page.waitForTimeout(100);
  const sets = (await zoomSets()).slice(before);
  assert.deepEqual(sets, [7]);
});

test('setting a facet to the value it has does not write it again', async () => {
  const before = (await zoomSets()).length;
  await click('Zoom 7 again');
  await page.waitForTimeout(200);
  assert.deepEqual((await zoomSets()).slice(before), []);
});

test('a facet the element changes is read back with change and runs no on-change', async () => {
  await click('Show zoom');
  await until(async () => /CHANGES/.test(await text('ZOOM')));
  const was = await text('ZOOM');
  const changes = Number(/CHANGES (\d+)/.exec(was)![1]);
  await page.evaluate(([s]) => (document.querySelector(s as string) as unknown as { personZoom: (z: number) => void }).personZoom(9), [MAIN]);
  await page.waitForTimeout(150);
  await click('Show zoom');
  await until(async () => (await text('ZOOM')).startsWith('ZOOM 9 '));
  assert.equal(await text('ZOOM'), `ZOOM 9 CHANGES ${changes}`);
});

// ---------- on-change ----------

test('a change with the same value runs no on-change; a new value runs it once', async () => {
  await click('Set value');
  await until(async () => page.evaluate(([s]) => !!(document.querySelector(s as string) as unknown as { value: unknown }).value, [MAIN]));
  await click('Show zoom');
  await until(async () => /CHANGES/.test(await text('ZOOM')));
  const changes = Number(/CHANGES (\d+)/.exec(await text('ZOOM'))![1]);
  await page.evaluate(([s]) => (document.querySelector(s as string) as unknown as { sameChange: () => void }).sameChange(), [MAIN]);
  await page.waitForTimeout(150);
  await click('Show zoom');
  await page.waitForTimeout(50);
  assert.match(await text('ZOOM'), new RegExp(`CHANGES ${changes}$`));
  await page.evaluate(([s]) => (document.querySelector(s as string) as unknown as { personValue: (v: unknown) => void }).personValue({ fresh: 1 }), [MAIN]);
  await logHas('[change #(fresh: 1)]');
  await page.waitForTimeout(100);
  await click('Show zoom');
  await until(async () => new RegExp(`CHANGES ${changes + 1}$`).test(await text('ZOOM')));
  const log = await logText();
  assert.equal(log.split('[change #(fresh: 1)]').length - 1, 1, log);
});

// ---------- in-place changes ----------

const elValue = (): Promise<{ nodes?: unknown[]; meta?: { title?: string } } | null> =>
  page.evaluate(([s]) => JSON.parse(JSON.stringify((document.querySelector(s as string) as unknown as { value: unknown }).value ?? null)), [MAIN]);

test('an append inside the value reaches the element', async () => {
  await click('Set value');
  await until(async () => (await elValue())?.nodes?.length === 1);
  await click('Add node');
  await until(async () => (await elValue())?.nodes?.length === 2).catch(async () => assert.fail(JSON.stringify(await elValue())));
});

test('a nested put inside the value reaches the element', async () => {
  await click('Put title');
  await until(async () => (await elValue())?.meta?.title === 'T').catch(async () => assert.fail(JSON.stringify(await elValue())));
});

// ---------- act ----------

test('act calls a listed method and gives what it answers', async () => {
  await click('Act fit');
  await outIs(/^OUT 42$/);
});

test('act/with passes a block of values', async () => {
  await click('Act echo');
  await outIs(/^OUT \[1 "a" \[2 3\]\]$/);
});

test('act with a name the style does not list is an error naming it', async () => {
  await click('Act unlisted');
  const out = await outIs(/^ERR /);
  assert.match(out, /zap/);
});

test('act with a listed name the element lacks is an error naming it', async () => {
  await click('Act missing');
  const out = await outIs(/^ERR /);
  assert.match(out, /missing/);
});

test('a method that throws is an error, not a broken page', async () => {
  await click('Act boom');
  console.log(`act on a method that throws gave: ${await outIs(/^ERR /)}`);
});

test('a promise that rejects is a script error, as a method that throws', async () => {
  await click('Act nope');
  assert.match(await outIs(/^ERR /), /Script error: act: nope: rejected inside/);
  await click('Act boom');
  assert.match(await outIs(/^ERR /), /Script error: act: boom: boom inside/);
});

test('act waits for a promise without stopping the page', async () => {
  await click('Act fit');
  await outIs(/^OUT 42$/);
  await click('Act later');
  await page.evaluate(([s]) => (document.querySelector(s as string) as unknown as { dispatchEvent: (e: Event) => void })
    .dispatchEvent(new CustomEvent('ping', { detail: 'during' })), [PLAIN]);
  await logHas('[plain-ping "during"]', 300);
  assert.equal(await text('OUT|ERR'), 'OUT reset', 'act had not answered yet');
  await outIs(/^OUT #\(a: 1\)$/, 3000);
});

test('a promise resolving to a value JSON cannot write is an error naming the method; the page goes on', async () => {
  await click('Act bad');
  assert.match(await outIs(/^ERR /), /Script error: act: bad: its answer cannot be carried as JSON/);
  await click('Act fit');
  await outIs(/^OUT 42$/);
});

test('act before the element is defined gives none; once defined it calls', async () => {
  await click('Act late');
  await outIs(/^OUT none$/);
  await page.evaluate(() => (window as unknown as { defineLate: () => void }).defineLate());
  await click('Act fit');
  await outIs(/^OUT 42$/);
  await click('Act late');
  await outIs(/^OUT 42$/);
});

test('act on a hidden widget answers: its element is still on the page', async () => {
  await click('Act boom');
  await outIs(/^ERR /);
  await click('Act hidden');
  await outIs(/^OUT 42$/);
});

// ---------- a large value ----------

test('1000 nodes and 5000 edges as value, then a select at 4x slower CPU: handled in under 500 ms', async () => {
  await click('Big');
  await until(async () => (await page.evaluate(([s]) =>
    ((document.querySelector(s as string) as unknown as { value: { nodes?: unknown[]; edges?: unknown[] } }).value?.edges?.length ?? 0), [MAIN])) === 5000, 10000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  try {
    const ms = await page.evaluate(async ([s]) => {
      const el = document.querySelector(s as string)!;
      const t0 = performance.now();
      el.dispatchEvent(new CustomEvent('select', { detail: { row: { id: 500 } } }));
      await new Promise<void>(resolve => {
        const check = (): void => {
          if (document.body.innerText.includes('[select #(id: 500)]')) resolve();
          else requestAnimationFrame(check);
        };
        check();
      });
      return performance.now() - t0;
    }, [MAIN]);
    assert.ok(ms < 500, `took ${ms.toFixed(0)} ms`);
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
});

test('no errors on the page', () => assert.deepEqual(errors, []));
