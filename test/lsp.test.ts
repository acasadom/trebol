import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyze, wordAt, definitionOf } from '../tools/lsp-analysis.ts';

const CLI = new URL('../tools/cli.ts', import.meta.url).pathname;

const SRC = [
  'Trebol []',
  'import %parts.trb',
  'total-of: func ["Adds the prices." items [block!] /local sum] [',
  '    sum: $0',
  '    foreach item items [sum: sum + item]',
  '    sum',
  ']',
  'tax: 21',
  'print total-of [$1 $2]',
  'print markup',
].join('\n');

describe('analysis', () => {
  const a = analyze(SRC);

  test('definitions: functions, words, parameters, with their owner', () => {
    const named = (n: string, owner = '') => a.defs.find(d => d.name === n && d.owner === owner);
    assert.equal(named('total-of')?.kind, 'function');
    assert.equal(named('total-of')?.doc, 'Adds the prices.');
    assert.equal(named('tax')?.kind, 'variable');
    assert.equal(named('items', 'total-of')?.kind, 'parameter');
    assert.equal(named('sum', 'total-of')?.kind, 'parameter');
    assert.equal(named('sum'), undefined);
  });

  test('a definition covers the name, not the colon', () => {
    assert.deepEqual(a.defs.find(d => d.name === 'tax'), { line: 7, col: 0, length: 3, name: 'tax', kind: 'variable', owner: '' });
  });

  test('a use finds its definition: the function first, then the file', () => {
    const use = wordAt(a, 8, 8)!;
    assert.equal(use.name, 'total-of');
    assert.equal(definitionOf(a, use.name, use.owner)?.line, 2);
    const inner = wordAt(a, 5, 5)!;
    assert.deepEqual(inner, { name: 'sum', owner: 'total-of' });
    assert.equal(definitionOf(a, 'sum', 'total-of')?.line, 2);
    assert.equal(definitionOf(a, 'sum', ''), null);
  });

  test('a function inside another sees the words of the one around it; the header names the app of a test', () => {
    const b = analyze('Trebol [app: %main.trb]\nouter: function [fs] [walk: function [x] [walk x fs] walk fs]\ndo %more.trb');
    assert.equal(definitionOf(b, 'walk', 'walk')?.name, 'walk');
    assert.equal(definitionOf(b, 'fs', 'walk')?.owner, 'outer');
    assert.equal(b.app, 'main.trb');
    assert.deepEqual(b.runs, ['more.trb']);
    assert.equal(analyze('Trebol [app: none]').app, '');
    assert.equal(analyze('Trebol []').app, null);
  });

  test('imports are listed', () => {
    assert.deepEqual(a.imports, ['parts.trb']);
  });

  test('columns count UTF-16 units: a letter outside the BMP takes two', () => {
    const b = analyze('s: "😀" t: 1');
    assert.equal(b.defs.find(d => d.name === 't')?.col, 8);
  });

  test('text that does not load gives the error, 0-based', () => {
    const b = analyze('a: 1\nb: [');
    assert.equal(b.error?.line, 1);
    assert.match(b.error!.message, /missing \]/);
    assert.deepEqual(b.defs, []);
  });
});

function client() {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CLI, 'lsp'], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = Buffer.alloc(0);
  const messages: any[] = [];
  const waiting: Array<() => void> = [];
  child.stdout.on('data', (c: Buffer) => {
    buf = Buffer.concat([buf, c]);
    for (;;) {
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      const len = Number(/Content-Length: (\d+)/.exec(buf.subarray(0, end).toString())![1]);
      if (buf.length < end + 4 + len) return;
      messages.push(JSON.parse(buf.subarray(end + 4, end + 4 + len).toString()));
      buf = buf.subarray(end + 4 + len);
      waiting.splice(0).forEach(w => w());
    }
  });
  const next = async (pred: (m: any) => boolean): Promise<any> => {
    for (;;) {
      const i = messages.findIndex(pred);
      if (i >= 0) return messages.splice(i, 1)[0];
      await new Promise<void>(r => waiting.push(r));
    }
  };
  const send = (msg: object): void => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...msg });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  let id = 1;
  return {
    async request(method: string, params: object = {}): Promise<any> {
      const mine = id++;
      send({ id: mine, method, params });
      return (await next(m => m.id === mine)).result;
    },
    notify: (method: string, params: object) => send({ method, params }),
    published: (uri: string) => next(m => m.method === 'textDocument/publishDiagnostics' && m.params.uri === uri),
    kill: () => child.kill(),
    exit: () => new Promise<number | null>(r => {
      child.on('exit', r);
      send({ method: 'exit' });
    }),
  };
}

describe('the language server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trebol-lsp-'));
  writeFileSync(join(dir, 'parts.trb'), 'Trebol [exports: [markup]]\nmarkup: 1.3\n');
  const uri = pathToFileURL(join(dir, 'main.trb')).href;

  test('open, diagnose, symbols, definition (also in an import), hover, completion, shutdown', async t => {
    const c = client();
    t.after(() => c.kill());
    const init = await c.request('initialize', { capabilities: {} });
    assert.equal(init.capabilities.definitionProvider, true);
    c.notify('initialized', {});

    c.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'trebol', version: 1, text: 'f: func [x] [x' } });
    const bad = await c.published(uri);
    assert.equal(bad.params.diagnostics.length, 1);
    assert.equal(bad.params.diagnostics[0].severity, 1);

    c.notify('textDocument/didChange', { textDocument: { uri, version: 2 }, contentChanges: [{ text: SRC }] });
    assert.deepEqual((await c.published(uri)).params.diagnostics, []);

    const symbols = await c.request('textDocument/documentSymbol', { textDocument: { uri } });
    assert.deepEqual(symbols.map((s: any) => [s.name, s.kind]), [['total-of', 12], ['tax', 13]]);

    const here = await c.request('textDocument/definition', { textDocument: { uri }, position: { line: 8, character: 8 } });
    assert.deepEqual(here, { uri, range: { start: { line: 2, character: 0 }, end: { line: 2, character: 8 } } });

    const there = await c.request('textDocument/definition', { textDocument: { uri }, position: { line: 9, character: 8 } });
    assert.equal(there.uri, pathToFileURL(join(dir, 'parts.trb')).href);
    assert.equal(there.range.start.line, 1);

    const mine = await c.request('textDocument/hover', { textDocument: { uri }, position: { line: 8, character: 8 } });
    assert.match(mine.contents.value, /total-of: func \[/);
    assert.match(mine.contents.value, /Adds the prices\./);

    const lib = await c.request('textDocument/hover', { textDocument: { uri }, position: { line: 8, character: 2 } });
    assert.match(lib.contents.value, /print: (native|func) \[/);

    const labels = (await c.request('textDocument/completion', { textDocument: { uri }, position: { line: 9, character: 3 } })).map((i: any) => i.label);
    assert.ok(labels.includes('foreach') && labels.includes('total-of') && labels.includes('tax'));

    assert.equal(await c.request('shutdown'), null);
    assert.equal(await c.exit(), 0);
  });

  test('words nothing defines are warned about, only where the program runs them', async t => {
    const c = client();
    t.after(() => c.kill());
    await c.request('initialize', { capabilities: {} });
    const u = pathToFileURL(join(dir, 'warn.trb')).href;
    const text = [
      'Trebol []',
      'import %parts.trb',
      'show: func [x] [print x lost-word]',
      'foreach item [1 2] [print item]',
      'if markup [print missing-too]',
      'data: [not-a-word here]',
      'print find [also-data] 1',
    ].join('\n');
    c.notify('textDocument/didOpen', { textDocument: { uri: u, languageId: 'trebol', version: 1, text } });
    const d = (await c.published(u)).params.diagnostics;
    assert.deepEqual(d.map((x: any) => [x.severity, x.range.start.line, text.split('\n')[x.range.start.line]!.slice(x.range.start.character, x.range.end.character)]),
      [[2, 2, 'lost-word'], [2, 4, 'missing-too']]);
    // a file with no header is data: nothing in it is a word to check
    const v = pathToFileURL(join(dir, 'data.trb')).href;
    c.notify('textDocument/didOpen', { textDocument: { uri: v, languageId: 'trebol', version: 1, text: 'tyre 6\nbell 12' } });
    assert.deepEqual((await c.published(v)).params.diagnostics, []);
    // the words of the screen tests are known in a test file only
    const tt = pathToFileURL(join(dir, 'x.test.trb')).href;
    c.notify('textDocument/didOpen', { textDocument: { uri: tt, languageId: 'trebol', version: 1, text: 'Trebol []\nserve [GET "/x" [1]]' } });
    assert.deepEqual((await c.published(tt)).params.diagnostics, []);
    const nt = pathToFileURL(join(dir, 'x.trb')).href;
    c.notify('textDocument/didOpen', { textDocument: { uri: nt, languageId: 'trebol', version: 1, text: 'Trebol []\nserve [GET "/x" [1]]' } });
    assert.equal((await c.published(nt)).params.diagnostics.length, 1);
  });

  test('references and rename follow a word through the files that import it', async t => {
    const c = client();
    t.after(() => c.kill());
    const root = mkdtempSync(join(tmpdir(), 'trebol-lsp-ws-'));
    writeFileSync(join(root, 'parts.trb'), 'Trebol [exports: [markup]]\nmarkup: 1.3\nvat: func [x] [x * markup]\n');
    writeFileSync(join(root, 'other.trb'), 'Trebol []\nimport %parts.trb\nprint markup + 1\n');
    writeFileSync(join(root, 'alone.trb'), 'Trebol []\nmarkup: 5\nprint markup\n');
    const mainText = 'Trebol []\nimport %parts.trb\nprint markup\nget-it: func [x] [print x :markup]\nloop-it: function [x] [foreach markup [1] [print markup]]\n';
    const col = (line: number, nth = 0) => { let at = -1; for (let k = 0; k <= nth; k++) at = mainText.split('\n')[line]!.indexOf('markup', at + 1); return at; };
    const m = pathToFileURL(join(root, 'main.trb')).href;
    const rootUri = pathToFileURL(root).href;
    await c.request('initialize', { capabilities: {}, rootUri });
    c.notify('textDocument/didOpen', { textDocument: { uri: m, languageId: 'trebol', version: 1, text: mainText } });
    await c.published(m);
    const at = (line: number, character: number) => ({ textDocument: { uri: m }, position: { line, character } });
    const where = (r: any[]) => r.map(x => `${x.uri.split('/').pop()}:${x.range.start.line}:${x.range.start.character}`).sort();

    const refs = await c.request('textDocument/references', { ...at(2, 8), context: { includeDeclaration: true } });
    assert.deepEqual(where(refs), ['main.trb:2:6', `main.trb:3:${col(3)}`, 'other.trb:2:6', 'parts.trb:0:18', 'parts.trb:1:0', 'parts.trb:2:19']);
    const uses = await c.request('textDocument/references', { ...at(2, 8), context: { includeDeclaration: false } });
    assert.equal(uses.length, 5);

    // a word the loop defines is its own: not the one of parts.trb
    const loopRefs = await c.request('textDocument/references', { ...at(4, col(4) + 2), context: { includeDeclaration: true } });
    assert.deepEqual(where(loopRefs), [`main.trb:4:${col(4)}`, `main.trb:4:${col(4, 1)}`]);

    assert.deepEqual(await c.request('textDocument/prepareRename', at(2, 8)), { range: { start: { line: 2, character: 6 }, end: { line: 2, character: 12 } }, placeholder: 'markup' });
    assert.equal(await c.request('textDocument/prepareRename', at(2, 2)), null);

    const edit = await c.request('textDocument/rename', { ...at(2, 8), newName: 'rate' });
    const files = Object.keys(edit.changes).map(u => u.split('/').pop()).sort();
    assert.deepEqual(files, ['main.trb', 'other.trb', 'parts.trb']);
    assert.ok(Object.values(edit.changes).flat().every((e: any) => e.newText === 'rate'));
    assert.equal((Object.values(edit.changes).flat() as any[]).length, 6);
    assert.equal(await c.request('textDocument/rename', { ...at(2, 2), newName: 'rate' }), undefined);
    assert.equal(await c.request('textDocument/rename', { ...at(2, 8), newName: 'not a word' }), undefined);
  });

  test('exit without shutdown is code 1; an unknown request is answered with an error', async t => {
    const c = client();
    t.after(() => c.kill());
    await c.request('initialize', { capabilities: {} });
    assert.equal(await c.request('textDocument/foldingRange', {}), undefined);
    assert.equal(await c.exit(), 1);
  });
});
