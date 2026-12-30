// The graph face of the add-on package trebol-graph, checked against what its documentation promises
// (docs/ui/14-graphs.md) without a browser: in screen tests signal plays the person and the facets read as the
// app left them, act gives none; `trebol check` knows the graph once the package is imported and reads its
// rules, each problem at its place.

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as runTests } from '../tools/test.ts';
import { check } from '../tools/check.ts';

const ROOT = join(import.meta.dirname, '..');
const GRAPH = fileURLToPath(new URL('../addons/graph/', import.meta.url));

async function ran(files: string[]): Promise<{ passed: boolean; lines: string[] }> {
  const lines: string[] = [];
  const passed = await runTests(files.map(f => relative(process.cwd(), join(ROOT, f))), l => lines.push(l));
  return { passed, lines };
}

const at = (l: string): string => l.replace(/\S*test\/fixtures\/screens\//g, '');

let result: Promise<{ passed: boolean; lines: string[] }> | undefined;
const once = (): Promise<{ passed: boolean; lines: string[] }> => (result ??= ran(['test/fixtures/screens/graph-spec.test.trb']));

function status(lines: string[], line: number): string {
  const l = lines.map(at).find(l => new RegExp(`^(ok|FAIL)\\s+graph-spec\\.test\\.trb:${line}:`).test(l));
  return l ? l.split(/\s+/)[0]! : `no result for line ${line}: ${lines.join('\n')}`;
}

function failure(lines: string[], line: number): string {
  const all = lines.map(at);
  const i = all.findIndex(l => new RegExp(`^FAIL\\s+graph-spec\\.test\\.trb:${line}:`).test(l));
  if (i < 0) return '';
  const out: string[] = [];
  for (let j = i + 1; j < all.length && /^\s+/.test(all[j]!); j++) out.push(all[j]!.trim());
  return out.join('\n');
}

const passes = async (line: number): Promise<void> => {
  const { lines } = await once();
  assert.equal(status(lines, line), 'ok', failure(lines, line) || lines.join('\n'));
};

describe('a graph in screen tests', () => {
  test('the text after the name is what the graph shows with no nodes: face-of finds the graph by it', () => passes(4));
  test('nodes and edges read as the program set them', () => passes(9));
  test('signal select with a node: selected is its row, on-select runs with row and event/kind "node"', () => passes(14));
  test('signal select with an edge: event/kind "edge", the row tells itself by from and to', () => passes(20));
  test('a choice of nothing: selected and row are none, and so is event/kind', () => passes(26));
  test('several chosen: selected and row are a block of their rows, event/kind "many"', () => passes(33));
  test('signal expand runs on-expand with the node in row; nodes set from inside it are kept', () => passes(40));
  test('signal menu opens the graph\'s menu; picking an item runs on-menu with the choice in selected', () => passes(49));
  test('highlight and hide read as the app left them, and hidden nodes stay in nodes', () => passes(57));
  test('highlight none and hide as an empty map clear them', () => passes(62));
  test('nothing is laid out: positions stays what the program set, also when nodes are set again', () => passes(69));
  test('act gives none in screen tests: fit from a handler, picture, fit-selection, unpin', async () => {
    for (const line of [75, 80, 81, 82]) await passes(line);
  });
  test('act with a name the graph does not have is an error naming it, also in screen tests', async () => {
    const { lines } = await once();
    assert.equal(status(lines, 84), 'FAIL');
    assert.match(failure(lines, 84), /zap/);
  });
  test('the run counts every test and the one failure', async () => {
    const { passed, lines } = await once();
    assert.equal(passed, false);
    assert.equal(lines.at(-1), '16 tests, 1 failed.', lines.map(at).join('\n'));
  });
});

// ---------- trebol check ----------

const temps: string[] = [];
after(() => { for (const t of temps) rmSync(t, { recursive: true, force: true }); });

/** A folder with node_modules/trebol-graph in it, as `npm install trebol-graph` puts it. */
function withGraph(): string {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-graph-spec-'));
  temps.push(dir);
  mkdirSync(join(dir, 'node_modules'));
  symlinkSync(GRAPH, join(dir, 'node_modules', 'trebol-graph'), 'dir');
  return dir;
}

/** Checks app.trb with the given source in a folder that has the package; the problems, as `app.trb:L:C  text`. */
async function problems(src: string, dir = withGraph()): Promise<{ clean: boolean; lines: string[] }> {
  const file = join(dir, 'app.trb');
  writeFileSync(file, src);
  const lines: string[] = [];
  const clean = await check([file], l => lines.push(l));
  return { clean, lines: lines.map(l => l.startsWith(dir) ? l.slice(dir.length + 1) : l) };
}

const app = (rules: string): string => `Trebol [title: "Rules"]
import 'trebol-graph
view [
    graph shop [
${rules}
    ]
]
`;
// the rules start on line 5 of app.trb

/** The one problem of a view, on the given line, its text matching. */
async function oneProblem(rules: string, line: number, re: RegExp): Promise<void> {
  const { clean, lines } = await problems(app(rules));
  assert.equal(clean, false, 'the view has a problem');
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0]!, new RegExp(`^app\\.trb:${line}:\\d+\\s`), lines[0]);
  assert.match(lines[0]!, re, lines[0]);
}

describe('trebol check and the graph', () => {
  test('without the import, graph is a word the view does not know', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trebol-graph-spec-'));
    temps.push(dir);
    const { clean, lines } = await problems(`Trebol [title: "No import"]
view [
    graph shop [caption name]
]
`, dir);
    assert.equal(clean, false);
    assert.ok(lines.some(l => /^app\.trb:3:\d+\s/.test(l) && /graph/.test(l)), lines.join('\n'));
  });

  test('with the import, the rules of the documentation are no problem', async () => {
    const { clean, lines } = await problems(app(`        caption name
        label Customer [color teal]
        label Bike [color orange size-by repairs 10 28]
        label Part [color gray caption code]
        label "Spare part" [color gold]
        label Region [color-by region size 8]
        type NEEDS [color red]
        type RIDES [caption none]
        color-by community`));
    assert.deepEqual(lines, ['No problems.']);
    assert.equal(clean, true);
  });

  test('a graph with no rules, an empty text and handlers is no problem', async () => {
    const { clean, lines } = await problems(`Trebol [title: "Plain"]
import 'trebol-graph
view [
    global graph shop "Workshop" "Nothing in the workshop yet" [caption name] menu ["Open" open] on-select [print row] on-expand [print row] on-menu [print event/picked]
    graph other []
]
`);
    assert.deepEqual(lines, ['No problems.']);
    assert.equal(clean, true);
  });

  test('a word a rule does not take is a problem at its place', () =>
    oneProblem(`        caption name
        label Bike [colour teal]`, 6, /colour/));

  test('a color the draw dialect does not have is a problem', () =>
    oneProblem(`        label Bike [color bleu]`, 5, /bleu/));

  test('a color of an edge type is read the same way', () =>
    oneProblem(`        caption name
        type NEEDS [color reddish]`, 6, /reddish/));

  test('a size-by whose smallest radius is larger than its largest is a problem', () =>
    oneProblem(`        caption name
        label Bike [color orange size-by repairs 28 10]`, 6, /size-by|28|10/));

  test('a negative size is a problem', () =>
    oneProblem(`        label Bike [size -4]`, 5, /size|-4/));

  test('a label without a block is a problem', () =>
    oneProblem(`        caption name
        label Bike
        type NEEDS [color red]`, 6, /label|Bike/));

  test('a type without a block is a problem', () =>
    oneProblem(`        caption name
        label Bike [color orange]
        type NEEDS`, 7, /type|NEEDS/));

  test('a word the graph block does not take is a problem', () =>
    oneProblem(`        caption name
        colour-by region`, 6, /colour-by/));

  test('each problem of a view is told, each at its own line', async () => {
    const { clean, lines } = await problems(app(`        label Bike [colour teal]
        label Part [color bleu]
        label Repair [size -4]`));
    assert.equal(clean, false);
    assert.deepEqual(lines.map(l => /^app\.trb:(\d+):/.exec(l)?.[1]), ['5', '6', '7'], lines.join('\n'));
  });
});
