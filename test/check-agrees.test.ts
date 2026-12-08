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
  '[tabs ["Tab" [X]]]',
  '[tabs ["Tab" [text "a" X]]]',
  '[tabs ["One" [text "a"] "Two" [X]]]',
  '[button "Go" [X]]',
  '[button "Go" menu X]',
  '[toolbar [X]]',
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
  assert.ok(errors > 100 && errors < cases.length - 30, `${errors} of ${cases.length} cases are errors`);
});

test('check reads a block the program changed as the interpreter does', async () => {
  const starts = ['[buton "Unused"]', '[text "a" buton "Unused"]', '[text "a"]', '[]'];
  const steps = [
    '', 'clear rows', 'remove rows', 'remove/part rows 2', 'remove/part rows 1', 'take rows', 'take/part rows 2',
    'append rows [buton "Oops"]', 'append/only rows [buton "Oops"]', 'insert rows [buton "x"]', 'insert/only rows [buton "x"]',
    'clear rows\nrows: [buton "Oops"]', 'rows: [text "ok"]\nremove/part rows 1', 'reverse rows', 'append rows \'text',
    'wipe: does [clear rows]', 'wipe: does [clear rows]\nwipe', 'if true [clear rows]', 'n: 2\nremove/part rows n',
    'append rows [text "a"]\nremove/part rows 2', 'remove/part rows 4 - 2', 'remove/part rows 1 + 1', 'remove/part rows 2 * 1',
  ];
  const dir = mkdtempSync(join(tmpdir(), 'trebol-agrees-'));
  const programs = starts.flatMap(start => steps.map(step => `Trebol []\nrows: ${start}\n${step}\np: layout compose [text "OK" (rows)]\n`));
  const flagged: boolean[] = [];
  const unverified: boolean[] = [];
  for (let i = 0; i < programs.length; i++) {
    const file = join(dir, `p${i}.trb`);
    writeFileSync(file, programs[i]!);
    const lines: string[] = [];
    await check([file], l => lines.push(l));
    flagged.push(lines.some(l => !l.includes('No problems') && !l.includes('warning: not verified')));
    unverified.push(lines.some(l => l.includes('warning: not verified')));
  }
  const host = startHost({ onError: () => {}, loader: { base: 'file:///', read: href => readFile(fileURLToPath(href), 'utf8') } });
  await startUi(host);
  const differences: string[] = [];
  for (let i = 0; i < programs.length; i++) {
    let errored = false;
    try { await runSource(host, programs[i]!.replace('Trebol []\n', '')); } catch { errored = true; }
    // a program check cannot follow is left unflagged: only a problem check reports that the program does not have is a difference
    if (flagged[i] && !errored) differences.push(`${JSON.stringify(programs[i])}  check: problem, runs: fine`);
    // and a plain case it can follow must be reported
    if (!flagged[i] && errored && !/n: 2|if true|wipe|[-+*] \d/.test(programs[i]!)) differences.push(`${JSON.stringify(programs[i])}  check: none, runs: error`);
    // a program check cannot follow and that is an error when run is never presented as clean: check says it did not verify
    if (!flagged[i] && errored && !unverified[i]) differences.push(`${JSON.stringify(programs[i])}  check: clean, runs: error, and no warning that it was not verified`);
  }
  assert.deepEqual(differences, []);
});
