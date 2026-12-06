// `trebol check` and the interpreter agree: a layout that compose builds is a problem for check exactly when
// running it is an error. Every shape of block a paren can stand in is tried with every kind of block
// the paren can hold, in every kind of compose, so a shape check reads wrong shows as a difference
// and a new way of reading a block is held to the same measure.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startHost, startUi, runSource } from '../src/host/index.ts';
import { check } from '../tools/check.ts';

// what a paren can hold: a name for each, and the Trebol text of the block it is set to
const HOLDS: Record<string, string> = {
  faces: '[text "a" button "b"]',
  broken: '[buton "Oops"]',
  items: '["Light" light "Dark" dark]',
  bar: '[text "a" --- text "b"]',
  brokenbar: '[text "a" --- buton "b"]',
  action: '[print 1]',
};

// where the paren stands; X is the paren, which compose replaces
const SHAPES: string[] = [
  '[X]',
  '[panel X]',
  '[column X]',
  '[column [X]]',
  '[column [text "a" X]]',
  '[dialog "Details" width large X]',
  '[desktop menu X [text "OK"]]',
  '[desktop menu ["Light" light] X]',
  '[desktop toolbar X [text "OK"]]',
  '[desktop toolbar X]',
  '[column [panel X]]',
  '[tabs ["Tab" [X]]]',
  '[tabs ["Tab" [text "a" X]]]',
  '[tabs ["One" [text "a"] "Two" [X]]]',
  '[button "Go" [X]]',
  '[button "Go" menu X]',
  '[button "Go" on-click X]',
  '[panel [X]]',
  '[toolbar [X]]',
  '[toolbar [text "a" X]]',
  '[form [X submit "Ok" [print 1]]]',
];
const MODES = ['compose', 'compose/only', 'compose/deep', 'compose/deep/only'];

test('check says there is a problem exactly when running the layout is an error', async () => {
  const cases: Array<{ shape: string; holds: string; mode: string; src: string }> = [];
  for (const mode of MODES) for (const shape of SHAPES) for (const holds of Object.keys(HOLDS)) {
    cases.push({ shape, holds, mode, src: `v: layout ${mode} ${shape.replaceAll('X', '(' + holds + ')')}` });
  }
  const defs = Object.entries(HOLDS).map(([k, v]) => `${k}: ${v}`);
  // one file: the blocks first, then a layout on each line, so a problem says which case it is by its line
  const file = join(mkdtempSync(join(tmpdir(), 'trebol-agrees-')), 'app.trb');
  writeFileSync(file, ['Trebol []', ...defs, ...cases.map(c => c.src)].join('\n') + '\n');
  const lines: string[] = [];
  await check([file], l => lines.push(l));
  const first = defs.length + 2;
  const flagged = new Set<number>();
  for (const l of lines) {
    const m = /app\.trb:(\d+):/.exec(l);
    if (m) flagged.add(Number(m[1]) - first);
  }

  const host = startHost({ onError: () => {}, loader: { base: 'file:///', read: href => readFile(fileURLToPath(href), 'utf8') } });
  await startUi(host);
  await runSource(host, defs.join('\n'));
  const differences: string[] = [];
  let errors = 0;
  for (let i = 0; i < cases.length; i++) {
    let errored = false;
    try { await runSource(host, cases[i].src); } catch { errored = true; }
    if (errored) errors++;
    if (errored !== flagged.has(i)) {
      differences.push(`${cases[i].src}  runs: ${errored ? 'error' : 'fine'}, check: ${flagged.has(i) ? 'problem' : 'none'}`);
    }
  }
  assert.deepEqual(differences, []);
  // the cases are not all fine, nor all wrong: both sides of the measure are used
  assert.ok(errors > 100 && errors < cases.length - 50, `${errors} of ${cases.length} cases are errors`);
});
