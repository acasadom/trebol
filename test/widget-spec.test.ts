// Screen tests of a widget: signal sends what its element would (select, menu, any other event), act gives none
// with no browser, and what cannot be done fails the test naming why.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, relative } from 'node:path';
import { test as runTests } from '../tools/test.ts';

const ROOT = join(import.meta.dirname, '..');

async function ran(files: string[]): Promise<{ passed: boolean; lines: string[] }> {
  const lines: string[] = [];
  const passed = await runTests(files.map(f => relative(process.cwd(), join(ROOT, f))), l => lines.push(l));
  return { passed, lines };
}

const at = (l: string): string => l.replace(/\S*test\/fixtures\/screens\//g, '');

let result: Promise<{ passed: boolean; lines: string[] }> | undefined;
const once = (): Promise<{ passed: boolean; lines: string[] }> => (result ??= ran(['test/fixtures/screens/widget-spec.test.trb']));

function status(lines: string[], line: number): string {
  const l = lines.map(at).find(l => new RegExp(`^(ok|FAIL)\\s+widget-spec\\.test\\.trb:${line}:`).test(l));
  return l ? l.split(/\s+/)[0]! : `no result for line ${line}: ${lines.join('\n')}`;
}

function failure(lines: string[], line: number): string {
  const all = lines.map(at);
  const i = all.findIndex(l => new RegExp(`^FAIL\\s+widget-spec\\.test\\.trb:${line}:`).test(l));
  if (i < 0) return '';
  const out: string[] = [];
  for (let j = i + 1; j < all.length && /^\s+/.test(all[j]!); j++) out.push(all[j]!.trim());
  return out.join('\n');
}

test('signal select chooses the row it carries and runs on-select with row', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 4), 'ok', failure(lines, 4));
});

test('signal select with a detail that is not an object chooses all of it', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 9), 'ok', failure(lines, 9));
});

test('signal select with an object with no row chooses the whole object', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 14), 'ok', failure(lines, 14));
});

test("signal of another event runs its on- handler with the detail's keys as words of event", async () => {
  const { lines } = await once();
  assert.equal(status(lines, 18), 'ok', failure(lines, 18));
});

test('signal with none as detail runs the handler with event/detail none', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 22), 'ok', failure(lines, 22));
});

test('signal with text as detail gives it as event/detail', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 26), 'ok', failure(lines, 26));
});

test("signal menu opens the face's context menu for pick-menu, with the event's row as selected", async () => {
  const { lines } = await once();
  assert.equal(status(lines, 30), 'ok', failure(lines, 30));
});

test('signal menu with no x and y still opens the menu', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 35), 'ok', failure(lines, 35));
});

test('signal select then menu: the menu on-select gave is the one picked from', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 40), 'ok', failure(lines, 40));
});

test('act gives none in screen tests, also act/with', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 47), 'ok', failure(lines, 47));
  assert.equal(status(lines, 48), 'ok', failure(lines, 48));
});

test('signal on a face that is not a widget fails the test', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 50), 'FAIL');
  assert.match(failure(lines, 50), /Not a widget/);
});

test('signal on nothing on the screen fails the test naming it', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 51), 'FAIL');
  assert.match(failure(lines, 51), /Nothing here/);
});

test('act with a name the style does not list is an error naming it, also in screen tests', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 52), 'FAIL');
  assert.match(failure(lines, 52), /zap/);
});

test('signal on a button on show fails, and does not say the button is not on the screen', async () => {
  const { lines } = await once();
  assert.equal(status(lines, 53), 'FAIL');
  const why = failure(lines, 53);
  assert.match(why, /Rate/);
  assert.doesNotMatch(why, /nothing on the screen/, why);
});

test('the run counts every test and the failures', async () => {
  const { passed, lines } = await once();
  assert.equal(passed, false);
  assert.equal(lines.at(-1), '15 tests, 4 failed.', lines.map(at).join('\n'));
});
