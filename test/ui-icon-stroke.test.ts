// stroke: how heavy the line of a face's icons is (light normal heavy), chosen by the program
// for one face, or by the data of the row a face is made from. It is a field of every face, so
// every face with an icon takes it; the host turns it into a class and the theme into a width.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { form, mold, errorField, type ObjectCell } from '../src/core/index.ts';
import { startHost, startUi, runSource } from '../src/host/index.ts';
import { themeCss, LOOKS, DEFAULT_THEME } from '../src/host/theme.ts';

async function ev(src: string): Promise<string> {
  const host = startHost({ onError: () => {}, loader: { base: 'file:///', read: href => readFile(fileURLToPath(href), 'utf8') } });
  await startUi(host);
  try {
    return mold(await runSource(host, src));
  } catch (e) {
    return `error: ${form(errorField(e as ObjectCell, 'message'))}`;
  }
}

/** The stroke of the first face of a layout. */
const strokeOf = (face: string): Promise<string> => ev(`v: layout [${face}]  v/pane/1/stroke`);

test('a face without stroke has none; one written in the layout keeps it', async () => {
  assert.equal(await strokeOf('tile #folder "A"'), 'none');
  assert.equal(await strokeOf('tile #folder "A" stroke heavy'), 'heavy');
  assert.equal(await strokeOf('button #star "Go" stroke light'), 'light');
  assert.equal(await strokeOf('field #user "Name" stroke heavy'), 'heavy');
});

test('the data of a row decides it, as it decides an icon', async () => {
  assert.equal(await ev(`
    rows: [#(icon: #folder weight: heavy) #(icon: #user weight: light)]
    collect [foreach r rows [v: layout compose [tile (r/icon) "T" stroke (r/weight)]  keep v/pane/1/stroke]]`), "[heavy light]");
});

test('a word that is not on the scale is a problem of the layout, with the one it may mean', async () => {
  const p = async (b: string): Promise<string> => ev(`e: try [layout [${b}]]  either error? e [find/tail e/message "layout: "] ["ok"]`);
  assert.match(await p('tile #folder "A" stroke havy'), /heavy/);
  assert.equal(await p('tile #folder "A" stroke normal'), '"ok"');
});

test('code changes it on the face', async () => {
  assert.equal(await ev('v: layout [tile #folder "A"]  t: v/pane/1  t/stroke: \'heavy  t/stroke'), 'heavy');
});

test('the theme multiplies its own line by the step, with a ceiling that keeps a small icon open', () => {
  const css = themeCss(DEFAULT_THEME);
  assert.match(css, /\.tb-icon \{[^}]*stroke-width: min\(calc\(var\(--tb-icon-stroke\) \* var\(--tb-stroke-k, 1\)\), 3\.25\);/);
  assert.match(css, /\.tb-stroke-light \{ --tb-stroke-k: \.7; \}/);
  assert.match(css, /\.tb-stroke-heavy \{ --tb-stroke-k: 1\.5; \}/);
  assert.ok(Object.keys(LOOKS).length > 0);
});
