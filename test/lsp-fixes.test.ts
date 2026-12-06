import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LspSession } from '../tools/lsp-session.ts';

/** A session over a temporary workspace, with the answers it sent. */
function workspace(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'trebol-lsp-fix-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const sent: any[] = [];
  const session = new LspSession(m => sent.push(m));
  let id = 1;
  const uri = (name: string) => pathToFileURL(join(root, name)).href;
  const call = async (method: string, params: object): Promise<any> => {
    const mine = id++;
    await session.handle({ jsonrpc: '2.0', id: mine, method, params });
    const r = sent.find(m => m.id === mine);
    sent.splice(sent.indexOf(r), 1);
    return r;
  };
  return {
    root, uri, sent,
    start: () => call('initialize', { capabilities: {}, rootUri: pathToFileURL(root).href }),
    async open(name: string): Promise<void> {
      const text = files[name]!;
      await session.handle({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri: uri(name), languageId: 'trebol', version: 1, text } } });
    },
    rename: async (name: string, line: number, character: number, newName: string) => call('textDocument/rename', { textDocument: { uri: uri(name) }, position: { line, character }, newName }),
    refs: async (name: string, line: number, character: number) => (await call('textDocument/references', { textDocument: { uri: uri(name) }, position: { line, character }, context: { includeDeclaration: true } })).result,
    definition: async (name: string, line: number, character: number) => (await call('textDocument/definition', { textDocument: { uri: uri(name) }, position: { line, character } })).result,
    diagnostics: (name: string) => [...sent].reverse().find(m => m.method === 'textDocument/publishDiagnostics' && m.params.uri === uri(name))?.params.diagnostics,
  };
}

/** The edits of a rename as `file:line:col`. */
const edits = (r: any): string[] =>
  Object.entries(r.result.changes).flatMap(([u, list]) => (list as any[]).map(e => `${u.split('/').pop()}:${e.range.start.line}:${e.range.start.character}`)).sort();

describe('paths', () => {
  test('the head of a path is a use of the word: renaming it edits the path', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\nm: make object! [rate: 1]\nprint m/rate\nm/rate: 2\nprint :m/rate\n' });
    await w.start();
    await w.open('a.trb');
    assert.deepEqual(edits(await w.rename('a.trb', 1, 0, 'obj')), ['a.trb:1:0', 'a.trb:2:6', 'a.trb:3:0', 'a.trb:4:7']);
  });

  test('the field of a path is the word of the file that `m` imports; renaming it there edits the importer', async () => {
    const w = workspace({
      'lib.trb': 'Trebol [exports: [rate]]\nrate: 21\nother: 1\n',
      'main.trb': 'Trebol []\nm: import %lib.trb\nprint m/rate\nprint m/other\nprint m/rate + 1\n',
    });
    await w.start();
    await w.open('lib.trb');
    await w.open('main.trb');
    assert.deepEqual(edits(await w.rename('lib.trb', 1, 0, 'vat')), ['lib.trb:0:18', 'lib.trb:1:0', 'main.trb:2:8', 'main.trb:4:8']);
    // from the importer: the field is a use of the definition
    const d = await w.definition('main.trb', 2, 8);
    assert.equal(d.uri, w.uri('lib.trb'));
    assert.equal(d.range.start.line, 1);
    // renaming `m` edits its head, never the field
    assert.deepEqual(edits(await w.rename('main.trb', 1, 0, 'mod')), ['main.trb:1:0', 'main.trb:2:6', 'main.trb:3:6', 'main.trb:4:6']);
  });

  test('a field of an object that is not an import is left alone', async () => {
    const w = workspace({ 'lib.trb': 'Trebol []\nrate: 21\n', 'a.trb': 'Trebol []\no: make object! [rate: 1]\nprint o/rate\n' });
    await w.start();
    await w.open('lib.trb');
    await w.open('a.trb');
    assert.deepEqual(edits(await w.rename('lib.trb', 1, 0, 'vat')), ['lib.trb:1:0']);
  });
});

describe('case', () => {
  test('Foo and foo are one word: no false warning, and rename edits every spelling', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\nFoo: 7\nprint foo\nprint FOO\nshow: func [x] [print Foo + x]\n' });
    await w.start();
    await w.open('a.trb');
    assert.deepEqual(w.diagnostics('a.trb'), []);
    assert.deepEqual(edits(await w.rename('a.trb', 2, 7, 'bar')), ['a.trb:1:0', 'a.trb:2:6', 'a.trb:3:6', 'a.trb:4:22']);
  });

  test('across files, and a parameter of any spelling', async () => {
    const w = workspace({
      'lib.trb': 'Trebol []\nRate: 21\n',
      'main.trb': 'Trebol []\nimport %lib.trb\nprint rate\nf: func [Item] [print item]\n',
    });
    await w.start();
    await w.open('lib.trb');
    await w.open('main.trb');
    assert.deepEqual(w.diagnostics('main.trb'), []);
    assert.deepEqual(edits(await w.rename('lib.trb', 1, 0, 'vat')), ['lib.trb:1:0', 'main.trb:2:6']);
    assert.deepEqual(edits(await w.rename('main.trb', 3, 23, 'x')), ['main.trb:3:22', 'main.trb:3:9']);
  });
});
