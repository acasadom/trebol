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
  assert.deepEqual(await problemsOf('Trebol []\nrows: [buton "Unused"]\nrows/1: \'text\np: layout compose [(rows)]\n').then(r => r.map(l => l.slice(l.indexOf('warning')))), ['warning: not verified: (rows) held a block that the program then changed in a way check cannot follow, so what it puts in the layout was not checked']);
  // one that is not changed is still read
  const bad = await problemsOf('Trebol []\nrows: [buton "Unused"]\np: layout compose [text "OK" (rows)]\n');
  assert.ok(bad[0]!.includes('buton is not a style'), bad.join('\n'));
});

test('a paren inside what compose/deep puts in stays in the layout, and check says so', async () => {
  const lines = await problemsOf('Trebol []\nchildren: [text "OK"]\nrows: [panel [(children)]]\np: layout compose/deep [(rows)]\n');
  assert.equal(lines.length, 1);
  assert.ok(lines[0]!.includes('compose does not read (children)'), lines.join('\n'));
});

const L = 'p: layout compose [text "OK" (rows)]\n';
const reads = async (src: string): Promise<boolean> => (await problemsOf(`Trebol []\n${src}`)).some(l => l.includes('buton is not a style'));

test('a block is read as the last assignment left it, after what was done to it before', async () => {
  assert.ok(await reads(`rows: [text "Unused"]\nclear rows\nrows: [buton "Oops"]\n${L}`));
  assert.ok(!(await reads(`rows: [buton "Oops"]\nclear rows\n${L}`)));
  // a function that is declared and never called changes nothing; called, it does
  assert.ok(await reads(`rows: [buton "Oops"]\nreset-rows: does [clear rows]\n${L}`));
  assert.ok(await reads(`reset-rows: function [] [clear rows]\nrows: [buton "Oops"]\n${L}`));
  assert.ok(!(await reads(`rows: [buton "Oops"]\nreset-rows: does [clear rows]\nreset-rows\n${L}`)));
  assert.ok(!(await reads(`rows: [buton "Oops"]\nif true [rows: [text "a"]]\n${L}`)));
});

test('a changer with refinements is done on the block it is given when its operands are literals', async () => {
  assert.ok(!(await reads(`rows: [buton "Unused"]\nremove/part rows 2\n${L}`)));
  assert.ok(await reads(`rows: [text "a" buton "Unused"]\nremove/part rows 2\n${L}`));
  assert.ok(!(await reads(`rows: [text "a"]\nappend/only rows [buton "x"]\nremove/part rows 1\n${L}`)));
  assert.ok(await reads(`rows: [text "a"]\nappend rows [buton "Oops"]\n${L}`));
  // operands the program computes are not known: the block is not read
  assert.ok(!(await reads(`rows: [buton "Unused"]\nn: 2\nremove/part rows n\n${L}`)));
});

test('an operand that goes on as an expression is not the operand: remove/part rows 4 - 2 is not remove/part rows 4', async () => {
  // it takes two items off: read as 1 buton would stay and be reported, a problem the program does not have
  assert.ok(!(await reads(`rows: [text "a" buton "Oops"]\nremove/part rows 1 + 1\n${L}`)));
  // check does not follow it, so it does not call the layout clean
  assert.ok((await problemsOf(`Trebol []\nrows: [text "a" buton "Oops"]\nremove/part rows 1 + 1\n${L}`)).every(l => l.includes('warning: not verified')));
});

test('check reads each program once: its time grows with the size of the program, not with its square', async () => {
  const program = (n: number) => 'Trebol []\nrows: [text "a"]\nappend rows [text "b"]\n'
    + Array.from({ length: n }, (_, i) => `p${i}: layout compose [text "OK" (rows)]\n`).join('');
  const time = async (n: number) => {
    const dir = mkdtempSync(join(tmpdir(), 'trebol-check-'));
    const file = join(dir, 'app.trb');
    writeFileSync(file, program(n));
    const t = performance.now();
    await checked([file]);
    return performance.now() - t;
  };
  await time(10);
  const small = await time(100);
  const big = await time(800);
  // linear is 8 times; quadratic 64
  assert.ok(big < small * 24, `100 layouts took ${small.toFixed(0)} ms, 800 took ${big.toFixed(0)} ms`);
});

test('a layout check could not verify is said so, not reported as clean', async () => {
  const warned = (lines: string[]) => lines.some(l => l.includes('warning: not verified: (rows)'));
  // proven to be fine: nothing is said
  assert.deepEqual(await problemsOf(`Trebol []\nrows: [text "a"]\n${L}`), ['No problems.']);
  // proven wrong: a problem
  assert.ok((await problemsOf(`Trebol []\nrows: [buton "Oops"]\n${L}`)).some(l => l.includes('buton is not a style')));
  // a block the program changed in a way check cannot follow: the layout it makes was not checked
  for (const step of ['remove/part rows 4 - 2', 'n: 2\nremove/part rows n', 'if true [clear rows]']) {
    const lines = await problemsOf(`Trebol []\nrows: [text "a" buton "Oops"]\n${step}\n${L}`);
    assert.ok(warned(lines), `${step}: ${lines.join('\n')}`);
    assert.ok(!lines.includes('No problems.'));
  }
  // the same through an alias of the block
  const aliased = await problemsOf(`Trebol []\nrows: [text "a"]\nr: rows\nappend r [buton "Oops"]\n${L}`);
  assert.ok(warned(aliased), aliased.join('\n'));
});

test('a block check lost track of stays unverified until the program sets it to something known', async () => {
  const warned = (lines: string[]) => lines.some(l => l.includes('warning: not verified: (rows)'));
  // a branch check does not run does not make the block known again
  const branch = await problemsOf(`Trebol []\nrows: [text "Ignored" buton "Oops"]\nremove/part rows 4 - 2\nif false [clear rows]\n${L}`);
  assert.ok(warned(branch), branch.join('\n'));
  // a later assignment of a block it can read makes it known: the problem is proven
  const known = await problemsOf(`Trebol []\nrows: [text "a"]\nremove/part rows 4 - 2\nrows: [buton "Oops"]\n${L}`);
  assert.ok(known.some(l => l.includes('buton is not a style')) && !warned(known), known.join('\n'));
  // a block a function of the program gives is not known
  const given = await problemsOf(`Trebol []\nmake-rows: does [reduce ['text "a" 'buton "Oops"]]\nrows: make-rows\n${L}`);
  assert.ok(warned(given), given.join('\n'));
});

test('what check cannot prove is a block it knows is not verified, never taken as no block', async () => {
  const warned = (lines: string[]) => lines.some(l => l.includes('warning: not verified: (rows)'));
  // copy of a literal block is a block, as written: the problem is proven
  const copied = await problemsOf(`Trebol []\nrows: copy [buton "Oops"]\n${L}`);
  assert.ok(copied.some(l => l.includes('buton is not a style')), copied.join('\n'));
  // a value check cannot tell (the result of a native that may give a block, a path, a program function)
  for (const set of ['rows: copy words-of system', 'rows: reduce [\'buton "Oops"]', 'rows: opts/rows', 'rows: first [[buton "Oops"]]']) {
    const lines = await problemsOf(`Trebol []\nopts: #(rows: 1)\n${set}\n${L}`);
    assert.ok(warned(lines), `${set}: ${lines.join('\n')}`);
  }
  // set where check does not know it runs
  for (const step of ['if true [rows: reduce [\'buton "Oops"]]', 'foreach n [1] [rows: reduce [\'buton "Oops"]]']) {
    const lines = await problemsOf(`Trebol []\n${step}\n${L}`);
    assert.ok(warned(lines), `${step}: ${lines.join('\n')}`);
  }
  // a value that is no block, proven: nothing is said
  for (const set of ['rows: 5', 'rows: "x"', 'rows: none', 'rows: join "a" "b"', 'rows: length? "abc"']) {
    assert.deepEqual(await problemsOf(`Trebol []\n${set}\n${L}`), ['No problems.'], set);
  }
  // an alias through a get-word: the block it changes is not the one that was set, so no problem is claimed
  const alias = await problemsOf(`Trebol []\nrows: [text "a" buton "Oops"]\nalias: :rows\nclear alias\n${L}`);
  assert.ok(warned(alias) && !alias.some(l => l.includes('buton is not a style')), alias.join('\n'));
});

test('a block check knows only in part, or that a function sets by name, is not taken as proven', async () => {
  const warned = (lines: string[]) => lines.some(l => l.includes('warning: not verified: (rows)'));
  // copy/part is the start of the block, not all of it: no problem is claimed from the part that is left out
  const part = await problemsOf(`Trebol []\nrows: copy/part [text "OK" buton "Unused"] 2\n${L}`);
  assert.ok(warned(part) && !part.some(l => l.includes('buton is not a style')), part.join('\n'));
  // set by name, in a function the program calls, or at the top level
  for (const body of ['insert-rows: does [set \'rows [buton "Oops"]]\ninsert-rows', 'set \'rows [buton "Oops"]', 'name: \'rows\nset name [buton "Oops"]']) {
    const lines = await problemsOf(`Trebol []\nrows: [text "a"]\n${body}\n${L}`);
    assert.ok(warned(lines), `${body}: ${lines.join('\n')}`);
  }
  // a function that calls the one that sets, and a computed name that makes the word for the first time
  for (const body of ['insert-rows: does [set \'rows [buton "Oops"]]\ninit: does [insert-rows]\ninit', 'insert-rows: does [set \'rows [buton "Oops"]]\nif true [insert-rows]', 'name: \'rows\nset name [buton "Oops"]']) {
    const lines = await problemsOf(`Trebol []\n${body}\n${L}`);
    assert.ok(warned(lines), `${body}: ${lines.join('\n')}`);
  }
  // a function that sets a number is no reason to doubt a word that holds one
  assert.deepEqual(await problemsOf(`Trebol []\nrows: 0\nbump: does [rows: rows + 1]\nbump\n${L}`), ['No problems.']);
});
