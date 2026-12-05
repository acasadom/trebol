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
  writeFileSync(join(dir, 'parts.trb'), 'Trebol []\nmarkup: 1.3\n');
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

  test('exit without shutdown is code 1; an unknown request is answered with an error', async t => {
    const c = client();
    t.after(() => c.kill());
    await c.request('initialize', { capabilities: {} });
    assert.equal(await c.request('textDocument/rename', {}), undefined);
    assert.equal(await c.exit(), 1);
  });
});
