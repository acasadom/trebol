// `trebol check`: the problems in the layouts of a file, found without running it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { check } from '../tools/check.ts';

const ROOT = join(import.meta.dirname, '..');

async function checked(files: string[]): Promise<{ clean: boolean; lines: string[] }> {
  const lines: string[] = [];
  const clean = await check(files, l => lines.push(l));
  return { clean, lines };
}

test('check lays out every view and layout block, the faces of screens and rows, without running the code', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Check"]
stylize [big: button [size: 'large]]
greet: does [view [txt "Hi"]]
1 + "never run"
view [
    big "Go"
    buton "Save" [view/only [field a "A" requird]]
    screens [
        home "Home" [on-enter [x] text "home" lable "x"]
        client "Client" [id] [text "c"]
    ]
    rows items min 1 [field a "A" hiden]
    choice "Pick" [alpha beta]
    widget <x-y> [zoom: no-such-word]
    tabs ["A" [text "a"] 1]
]
view compose/deep [text (name) button "a" menu (items) hiden  panel [(face) inert]  screens [home "Home" (home-faces)]]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, false);
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), [
    'app.trb:3:20   txt is not a style; did you mean text?',
    'app.trb:7:5    buton is not a style; did you mean button?',
    'app.trb:7:42   requird is not a word of field; did you mean required?',
    'app.trb:9:47   lable is not a style; did you mean table?',
    'app.trb:12:35  hiden is not a word of field; did you mean hidden?',
    'app.trb:15:26  tabs take a label and a block per tab',
    // in view compose [...], a paren is a value check cannot know
    'app.trb:17:56  hiden is not a word of button; did you mean hidden?',
  ]);
});

test('a face compose puts in ends at the next style, and what follows it is read as any face could take it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol []
x: [text "a"]
show-it: does [b/pane: layout/only compose/deep [form [(x) submit "Ok" [print 1]]]]
view [global b: column [] button "x" [show-it]]
view compose/deep [column [(made) [print 1] button "Ok" [print 1]]]
view compose/deep [column [(made) red submitt "Ok"]]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, false);
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), [
    'app.trb:6:39  submitt is not a style; did you mean submit?',
  ]);
});

test('check makes each machine without running it: its data is not worked out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Check"]
good: machine [data [n: 1 / 0]  initial a  state a []  from a to a on go set [n: 2]]
bad: machine [
    data [email: none]
    initial account
    state account [on-enter [data/emial: ""]]
]
worse: machine [initial a  state a []  from a to b on go]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, false);
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), [
    'app.trb:6:30  machine: data has no emial; did you mean email?',
    'app.trb:8:40  machine: no state b',
  ]);
});

test('check makes the fragments a machine uses, from the fragments written before it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Check"]
approval: fragment [signal [word!]] [
    initial waiting
    state waiting []
    state accepted []
    from waiting to accepted on signal
]
twice: fragment [] [initial one  state one [use approval with [signal: go]]]
process: machine [initial quote  state quote [use approval with [signal: yes]]  state other [use twice]  from quote to other on next]
print state-of process
`);
  const good = await checked([file]);
  assert.deepEqual(good.lines, ['No problems.']);
  assert.equal(good.clean, true);
  writeFileSync(file, `Trebol [title: "Check"]
early: machine [initial a  state a [use approval]]
approval: fragment [signal [word!]] [initial waiting  state waiting []]
bad: fragment [blank [no-such-type]] [initial a  state a []]
late: machine [initial a  state a [use aproval]  state b [use approval with [sign: go]]  from a to b on go]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, false);
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), [
    // a machine sees only the fragments written before it, as when the file runs
    'app.trb:2:37  machine: approval has no value: use takes the name of a fragment',
    'app.trb:4:1   fragment: no-such-type is not a type, in the types of blank',
    'app.trb:5:36  machine: aproval has no value: use takes the name of a fragment',
  ]);
});

test('a state no way leads to is a warning: check says it, and the file is still fine', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Check"]
m: machine [initial a  state a []  state b []  state c []  from a to b on go]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, true);
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), ['app.trb:2:48  warning: machine: no way leads to state c']);
  // with a mistake beside it, the file is not fine
  writeFileSync(file, `Trebol [title: "Check"]
m: machine [initial a  state a []  state b []  state c []  from a to b on go]
view [buton "Go"]
`);
  const after = await checked([file]);
  assert.equal(after.clean, false);
  assert.equal(after.lines.length, 2);
});

test('check knows the rules of the program, and finds a rule that cannot be one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Rules"]
rule 'even "Enter an even number" [even? to integer! value]
rule 'email "Mine" [true]
view [field n "N" even iban  field m "M" evn]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, false);
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), [
    'app.trb:3:1   rule: email is already a word of the dialect',
    'app.trb:4:42  evn is not a word of field; did you mean even?',
  ]);
});

test('check runs the imports at the top of a file, so it knows the rules of a package', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  mkdirSync(join(dir, 'node_modules', 'trebol-x'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', 'trebol-x', 'package.json'), '{"trebol": "x.trb"}');
  writeFileSync(join(dir, 'node_modules', 'trebol-x', 'x.trb'), `Trebol []\nrule 'postcode "Enter a postcode" [true]\n`);
  writeFileSync(join(dir, 'mine.trb'), `Trebol []\nrule 'even "Enter an even number" [true]\n`);
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Rules"]
import 'trebol-x
import %mine.trb
import 'trebol-nope
view [field p "P" postcode even  field q "Q" postcod]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, false);
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), [
    'app.trb:4:1   cannot find the package trebol-nope: no node_modules/trebol-nope/package.json',
    'app.trb:5:46  postcod is not a word of field; did you mean postcode?',
  ]);
});

test('a file that does not load is a problem; a clean one says so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  writeFileSync(join(dir, 'bad.trb'), 'view [text "a]');
  writeFileSync(join(dir, 'good.trb'), 'view [text "a"]');
  const bad = await checked([join(dir, 'bad.trb')]);
  assert.equal(bad.clean, false);
  assert.match(bad.lines[0]!, /bad\.trb: /);
  assert.deepEqual(await checked([join(dir, 'good.trb')]), { clean: true, lines: ['No problems.'] });
});

test('every example checks clean', async () => {
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.trb')) files.push(p);
    }
  };
  walk(join(ROOT, 'examples'));
  const { clean, lines } = await checked(files);
  assert.ok(clean, lines.map(l => relative(ROOT, l)).join('\n'));
});

test('check lays out the block a view compose splices in by a word set at the top of the program', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Spliced"]
dialogs: [
    global details: dialog "Details" size large [text "wide"]
]
other: 5
view compose [
    button "Open" [open details]
    (dialogs)
    (other)
    (unknown)
    (1 + 2)
    panel [(dialogs)]
]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, false);
  // reported at the view, where compose puts the block in; the paren in panel [...] is no splice without
  // compose/deep, it stays in the layout, and running it is an error
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), [
    'app.trb:7:19   size is not a word of dialog; write the size alone (large) or width large',
    'app.trb:12:12  compose does not read (dialogs) inside a block without /deep, or in what it put in',
  ]);
});

test('a block spliced by a word that is right is no problem', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Spliced"]
dialogs: [global details: dialog "Details" large [text "wide"]]
view compose [button "Open" [open details] (dialogs)]
`);
  const { clean, lines } = await checked([file]);
  assert.equal(clean, true);
  assert.deepEqual(lines, ['No problems.']);
});

test('check lays out a spliced block only where compose splices it, and as the word is set before the view', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const bad = '[global d: dialog "D" size large [text "x"]]';
  const run = async (body: string): Promise<string[]> => {
    const file = join(dir, 'app.trb');
    writeFileSync(file, `Trebol [title: "Order"]\n${body}\n`);
    return (await checked([file])).lines.map(l => l.startsWith(dir) ? l.slice(dir.length + 1) : l);
  };
  // nested blocks are not spliced by compose, but are by compose/deep
  assert.deepEqual(await run(`rows: ${bad}\nview compose [button "Go" [(rows)]]`), ['No problems.']);
  assert.match((await run(`rows: ${bad}\nview compose/deep [panel [(rows)]]`))[0]!, /size/);
  // ... but the block of a button is its action, whatever the paren holds: [payload 123] is no layout
  assert.deepEqual(await run(`rows: [payload 123]\nview compose/deep/only [button "Go" [(rows)]]`), ['No problems.']);
  assert.deepEqual(await run(`rows: ${bad}\nview compose/deep [button "Go" [(rows)]]`), ['No problems.']);
  // the value at the view counts: none before it, or a block that comes after it, is nothing to lay out
  assert.deepEqual(await run(`rows: ${bad}\nrows: none\nview compose [button "Go" (rows)]`), ['No problems.']);
  assert.deepEqual(await run(`rows: none\nview compose [button "Go" (rows)]\nrows: ${bad}`), ['No problems.']);
  assert.match((await run(`rows: [button "x"]\nrows: ${bad}\nview compose [button "Go" (rows)]`))[0]!, /size/);
  // a view inside a function may run after any assignment: check does not guess
  assert.deepEqual(await run(`rows: ${bad}\nshow: does [view compose [button "Go" (rows)]]`), ['No problems.']);
  // compose/only puts a block in as one value: a menu list is data, no layout
  assert.deepEqual(await run(`looks: ["Light" light "Dark" dark]\nview compose/only [button "Mode" menu (looks)]`), ['No problems.']);
  // ... but the faces of a container are one: what a panel is given is laid out
  assert.match((await run(`rows: ${bad}\nview compose/only [panel (rows)]`))[0]!, /size/);
  // ... also when the container takes words and values before the paren
  assert.match((await run(`rows: ${bad}\nview compose/only [dialog "Details" width large (rows)]`))[0]!, /size/);
  assert.match((await run(`rows: [buton "Oops"]\nview compose/only [dialog "Details" width large (rows)]`))[0]!, /buton/);
  assert.deepEqual(await run(`looks: ["Light" light]\nview compose/deep/only [panel [button "Mode" menu (looks)]]`), ['No problems.']);
  // without /deep the paren stays in the panel, and running it is an error
  assert.match((await run(`looks: ["Light" light]\nview compose/only [panel [button "Mode" menu (looks)]]`))[0]!, /menu takes a block/);
  // ... also a container the program makes from another
  assert.match((await run(`rows: [buton "Oops"]\nstylize [my-panel: panel []]\nview compose/only [my-panel (rows)]`))[0]!, /buton/);
  // ... and the first item of the block is a face of the view
  assert.match((await run(`rows: ${bad}\nview compose/only [(rows)]`))[0]!, /size/);
});

test('size is no word of any face: the problem says how to write a size', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, `Trebol [title: "Size"]
view [button "Go" size large  dialog "D" width large [text "x"]]
`);
  const { lines } = await checked([file]);
  assert.deepEqual(lines.map(l => l.slice(dir.length + 1)), ['app.trb:2:19  size is not a word of button; write the size alone (large) or width large']);
});

/** The lines `check` gives for one program, without the directory. */
async function problemsOf(source: string): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
  const file = join(dir, 'app.trb');
  writeFileSync(file, source);
  const { lines } = await checked([file]);
  return lines.map(l => (l.startsWith(dir) ? l.slice(dir.length + 1) : l));
}

test('a paren that stands for no value in a view compose is no stray value after it', async () => {
  assert.deepEqual(await problemsOf('Trebol []\nx: []\np: layout compose [panel pad (x) 2 [text "OK"]]\n'), ['No problems.']);
});

test('a block the program changed before the view is not read as it was set', async () => {
  assert.deepEqual(await problemsOf('Trebol []\nrows: [buton "Unused"]\nclear rows\np: layout compose [text "OK" (rows)]\n'), ['No problems.']);
  assert.deepEqual(await problemsOf('Trebol []\nrows: [buton "Unused"]\nrows/1: \'text\np: layout compose [(rows)]\n'), ['No problems.']);
  // one that is not changed is still read
  const bad = await problemsOf('Trebol []\nrows: [buton "Unused"]\np: layout compose [text "OK" (rows)]\n');
  assert.ok(bad[0]!.includes('buton is not a style'), bad.join('\n'));
});

test('a paren inside what compose/deep puts in stays in the layout, and check says so', async () => {
  const lines = await problemsOf('Trebol []\nchildren: [text "OK"]\nrows: [panel [(children)]]\np: layout compose/deep [(rows)]\n');
  assert.equal(lines.length, 1);
  assert.ok(lines[0]!.includes('compose does not read (children)'), lines.join('\n'));
});
