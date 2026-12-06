import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LspSession } from '../tools/lsp-session.ts';
import { analyze } from '../tools/lsp-analysis.ts';

/** A session over a temporary workspace, with the answers it sent. */
function workspace(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'trebol-lsp-fix-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const sent: any[] = [];
  const session = new LspSession(m => sent.push(m));
  const send = (method: string, params: object) => session.handle({ jsonrpc: '2.0', method, params });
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
    root, uri, sent, session,
    start: () => call('initialize', { capabilities: {}, rootUri: pathToFileURL(root).href }),
    async open(name: string): Promise<void> {
      const text = files[name]!;
      await send('textDocument/didOpen', { textDocument: { uri: uri(name), languageId: 'trebol', version: 1, text } });
      await session.settled();
    },
    change: (name: string, text: string) => send('textDocument/didChange', { textDocument: { uri: uri(name) }, contentChanges: [{ text }] }),
    settled: () => session.settled(),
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
      'lib.trb': 'Trebol [exports: [rate]]\nRate: 21\n',
      'main.trb': 'Trebol []\nimport %lib.trb\nprint rate\nf: func [Item] [print item]\n',
    });
    await w.start();
    await w.open('lib.trb');
    await w.open('main.trb');
    assert.deepEqual(w.diagnostics('main.trb'), []);
    assert.deepEqual(edits(await w.rename('lib.trb', 1, 0, 'vat')), ['lib.trb:0:18', 'lib.trb:1:0', 'main.trb:2:6']);
    assert.deepEqual(edits(await w.rename('main.trb', 3, 23, 'x')), ['main.trb:3:22', 'main.trb:3:9']);
  });
});

describe('a name that is taken', () => {
  const refused = (r: any): string | undefined => r.error?.message;

  test('renaming onto a word of the file, or of a file that sees it, is refused', async () => {
    const w = workspace({
      'lib.trb': 'Trebol [exports: [rate vat]]\nrate: 21\nvat: 10\n',
      'main.trb': 'Trebol []\nimport %lib.trb\nbar: 1\nprint rate + bar\n',
    });
    await w.start();
    await w.open('lib.trb');
    await w.open('main.trb');
    assert.match(refused(await w.rename('main.trb', 2, 0, 'rate'))!, /already (defined|used)/);
    // `bar` is only in main.trb, which sees lib.trb: a new `bar` there would merge with it
    assert.match(refused(await w.rename('lib.trb', 1, 0, 'bar'))!, /already defined in main\.trb/);
    assert.match(refused(await w.rename('lib.trb', 1, 0, 'vat'))!, /already defined in lib\.trb/);
    assert.deepEqual(edits(await w.rename('lib.trb', 1, 0, 'free')), ['lib.trb:0:18', 'lib.trb:1:0', 'main.trb:3:6']);
  });

  test('a parameter of another function with that name is no clash; one of the same function is', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\ntax: 21\nf: func [item] [print item]\ng: func [tax] [print tax]\nh: func [a b] [print a + b]\n' });
    await w.start();
    await w.open('a.trb');
    assert.equal(refused(await w.rename('a.trb', 1, 0, 'item')), undefined);
    assert.match(refused(await w.rename('a.trb', 4, 9, 'b'))!, /already defined/);
    // `g` has its own `tax`: the global one can take any name
    assert.equal(refused(await w.rename('a.trb', 1, 0, 'a')), undefined);
    assert.equal(refused(await w.rename('a.trb', 1, 0, 'item')), undefined);
  });

  test('a parameter of the function that uses the word would take the use over', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\nfoo: 7\nf: func [bar] [foo]\ng: func [baz] [baz]\nprint f 3\n' });
    await w.start();
    await w.open('a.trb');
    assert.match(refused(await w.rename('a.trb', 1, 0, 'bar'))!, /would read it/);
    assert.equal(refused(await w.rename('a.trb', 1, 0, 'baz')), undefined, 'g does not use foo');
    assert.equal(refused(await w.rename('a.trb', 1, 0, 'other')), undefined);
  });

  test('a word of the library that the file uses is not taken over', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\nmarkup: 1\nprint markup\nprint form 3\n' });
    await w.start();
    await w.open('a.trb');
    assert.match(refused(await w.rename('a.trb', 1, 0, 'print'))!, /word of the library/);
    assert.equal(refused(await w.rename('a.trb', 1, 0, 'mold')), undefined);
  });
});

describe('what an import brings', () => {
  const lib = 'Trebol [exports: [pub]]\npub: 1\nsecret: 2\nexport marked: 3\nexport [a-b]\na-b: 4\n';

  test('only the exports are words of the importer; the rest are fields', async () => {
    const w = workspace({ 'lib.trb': lib, 'main.trb': 'Trebol []\nimport %lib.trb\nprint pub + marked + a-b\nprint secret\nprint m: import %lib.trb\n' });
    await w.start();
    await w.open('lib.trb');
    await w.open('main.trb');
    const d = w.diagnostics('main.trb');
    assert.equal(d.length, 1);
    assert.match(d[0].message, /^secret has no value/);
    assert.equal(d[0].range.start.line, 3);
  });

  test('renaming a word that is not exported leaves the importer alone', async () => {
    const w = workspace({ 'lib.trb': lib, 'main.trb': 'Trebol []\nimport %lib.trb\nsecret: 9\nprint secret\n' });
    await w.start();
    await w.open('lib.trb');
    await w.open('main.trb');
    assert.deepEqual(edits(await w.rename('lib.trb', 2, 0, 'hidden')), ['lib.trb:2:0']);
    assert.deepEqual(edits(await w.rename('lib.trb', 1, 0, 'shown')), ['lib.trb:0:18', 'lib.trb:1:0']);
  });
});

describe('file names', () => {
  test('a file with a space in its name is found, however the import writes it', async () => {
    const w = workspace({
      'lib space.trb': 'Trebol [exports: [rate]]\nrate: 3\n',
      'a.trb': 'Trebol []\nimport %"lib space.trb"\nprint rate\n',
      'b.trb': 'Trebol []\nimport %lib%20space.trb\nprint rate\n',
    });
    await w.start();
    for (const f of ['lib space.trb', 'a.trb', 'b.trb']) await w.open(f);
    for (const f of ['a.trb', 'b.trb']) {
      assert.deepEqual(w.diagnostics(f), []);
      assert.equal((await w.definition(f, 2, 7)).uri, w.uri('lib space.trb'));
    }
    assert.deepEqual(edits(await w.rename('lib space.trb', 1, 0, 'vat')), ['a.trb:2:6', 'b.trb:2:6', 'lib%20space.trb:0:18', 'lib%20space.trb:1:0']);
  });
});

describe('diagnostics', () => {
  test('they come after the answer, and a newer edit cancels the run in progress', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\nprint nope\n' });
    await w.start();
    await w.open('a.trb');
    const publishes = () => w.sent.filter(m => m.method === 'textDocument/publishDiagnostics');
    assert.equal(publishes().length, 1);
    w.sent.length = 0;
    await w.change('a.trb', 'Trebol []\nprint first-nope\n');
    assert.equal(publishes().length, 0, 'the edit is taken before the diagnostics are made');
    await w.change('a.trb', 'Trebol []\nprint second-nope\n');
    await w.settled();
    assert.equal(publishes().length, 1);
    assert.match(publishes()[0].params.diagnostics[0].message, /^second-nope has no value/);
  });

  test('a request is answered while diagnostics are due', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\nx: 1\nprint x\n' });
    await w.start();
    await w.open('a.trb');
    await w.change('a.trb', 'Trebol []\ny: 1\nprint y\n');
    const d = await w.definition('a.trb', 2, 6);
    assert.equal(d.range.start.line, 1);
  });
});

describe('the files that run a file', () => {
  test('are looked up once for all the words the diagnostics ask about, not once for each', async () => {
    const files: Record<string, string> = { 'main.trb': 'Trebol []\n' + 'print nothing-defines-this\n'.repeat(40) };
    for (let i = 0; i < 30; i++) files[`f${i}.trb`] = `Trebol []\nw${i}: ${i}\n`;
    const w = workspace(files);
    let reads = 0;
    const analysisOf = w.session.analysisOf.bind(w.session);
    w.session.analysisOf = async (u: string) => { reads++; return analysisOf(u); };
    await w.start();
    await w.open('main.trb');
    const published = w.sent.filter(m => m.method === 'textDocument/publishDiagnostics').at(-1);
    assert.equal(published.params.diagnostics.length, 40, 'every use is still reported');
    assert.ok(reads < 150, `${reads} files read; one pass over the project is about 30`);
  });
});

describe('a get-word in a path', () => {
  test('items/:key reads key: renaming key edits it, and it is found as a use', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\nkey: 1\nitems: [42]\nprint items/:key\nprint items/2/:key\nprint :items/:key\n' });
    await w.start();
    await w.open('a.trb');
    assert.deepEqual(edits(await w.rename('a.trb', 1, 0, 'index')), ['a.trb:1:0', 'a.trb:3:13', 'a.trb:4:15', 'a.trb:5:14']);
  });
});

describe('rename of a word with many uses', () => {
  test('the check of a new name does not grow with the square of the uses', async () => {
    const n = 30000;
    const w = workspace({ 'a.trb': `Trebol []\nrate: 1\n${'print rate\n'.repeat(n)}` });
    await w.start();
    await w.open('a.trb');
    const t = performance.now();
    const r = await w.rename('a.trb', 1, 0, 'tax');
    const ms = performance.now() - t;
    assert.equal(r.result.changes[w.uri('a.trb')].length, n + 1);
    // with the square of the uses this takes minutes; the bound is far above what the linear way takes
    assert.ok(ms < 8000, `rename took ${Math.round(ms)} ms`);
  });
});

describe('a segment written other than its value', () => {
  test('items/01/:key: the place of :key is where it is written, not where the value 1 would put it', async () => {
    const w = workspace({ 'a.trb': 'Trebol []\nkey: 1\nitems: [[1] [2]]\nprint items/01/:key\nprint items/#"a"/:key\n' });
    await w.start();
    await w.open('a.trb');
    assert.deepEqual(edits(await w.rename('a.trb', 1, 0, 'index')).filter(e => e.startsWith('a.trb:3')), ['a.trb:3:16']);
  });
});

describe('a slash that is not a segment separator of a path', () => {
  test('a slash inside a string, a paren or a block of an earlier segment does not hide the :key after it', async () => {
    const src = 'Trebol []\nkey: 1\nitems: [[1] [2]]\nprint items/(length? "a/b")/:key\nprint items/(pick [a/b] 1)/:key\nprint items/(length? {a/}/"x")/:key\n';
    const w = workspace({ 'a.trb': src });
    await w.start();
    await w.open('a.trb');
    const got = edits(await w.rename('a.trb', 1, 0, 'index'));
    assert.deepEqual(got.filter(e => /^a\.trb:[345]:/.test(e)).map(e => e.split(':')[1]), ['3', '4', '5']);
  });
  test('a path whose paren runs over several lines, or holds a comment with a slash, still shows the :key after it', async () => {
    const src = 'Trebol []\nkey: 1\nitems: [1]\nprint items/(length? [a\n b])/:key\nprint items/(1 ; a/b\n)/:key\n';
    const w = workspace({ 'a.trb': src });
    await w.start();
    await w.open('a.trb');
    assert.deepEqual(edits(await w.rename('a.trb', 1, 0, 'index')).filter(e => /^a\.trb:[3-6]:/.test(e)), ['a.trb:4:6', 'a.trb:6:3']);
  });
  test('a ; inside a tag is no comment: the :key after it still counts', async () => {
    const src = 'Trebol []\nkey: 1\nitems: [1]\nprint items/(either tag? <a;b> [1] [2])/:key\nprint items/(either tag? <a b=\"x>y;\"> [1] [2])/:key\n';
    const w = workspace({ 'a.trb': src });
    await w.start();
    await w.open('a.trb');
    assert.deepEqual(edits(await w.rename('a.trb', 1, 0, 'index')).filter(e => /^a\.trb:[34]:/.test(e)), ['a.trb:3:41', 'a.trb:4:48']);
  });
  test('a line with an emoji is measured once, not for each place in it', () => {
    const line = (n: number, lead: string): string => `Trebol []\nk: 1\nitems: [1]\n${lead}print [${Array.from({ length: n }, () => 'items/:k').join(' ')}]\n`;
    const time = (n: number): number => {
      const t0 = performance.now();
      analyze(line(n, '"😀" '));
      return performance.now() - t0;
    };
    time(500);
    const small = Math.min(time(1000), time(1000), time(1000));
    const big = Math.min(time(8000), time(8000), time(8000));
    assert.ok(big < small * 24, `1000 paths ${Math.round(small)} ms, 8000 paths ${Math.round(big)} ms`);
    // the column is in UTF-16 units: the emoji counts two
    const a = analyze(line(2, '"😀" '));
    assert.deepEqual(a.refs.filter(r => r.name === 'k' && r.line === 3).map(r => r.col), [19, 28]);
  });
  test('many paths on one line are analysed in time that grows with the line, not with paths times line', () => {
    const time = (n: number): number => {
      const src = `Trebol []\nk: 1\nitems: [1]\nprint [${Array.from({ length: n }, () => 'items/:k').join(' ')}]\n`;
      const t0 = performance.now();
      analyze(src);
      return performance.now() - t0;
    };
    time(500);
    const small = Math.min(time(1000), time(1000), time(1000));
    const big = Math.min(time(8000), time(8000), time(8000));
    // eight times the paths: about eight times the time when it grows with the line, sixty-four when with paths times line
    assert.ok(big < small * 24, `1000 paths ${Math.round(small)} ms, 8000 paths ${Math.round(big)} ms`);
  });
});

describe('diagnostics of a word nothing defines', () => {
  test('a word written many times is looked up once, not once for each time through a long chain of do', async () => {
    const files: Record<string, string> = {};
    const n = 30;
    for (let i = 0; i < n; i++) files[`f${i}.trb`] = `Trebol []\ndo %f${i + 1}.trb\n`;
    files[`f${n}.trb`] = 'Trebol []\n';
    files['f0.trb'] = `Trebol []\ndo %f1.trb\n${'print zzz\n'.repeat(300)}`;
    const w = workspace(files);
    await w.start();
    let calls = 0;
    const real = w.session.analysisOf.bind(w.session);
    w.session.analysisOf = (u: string) => { calls++; return real(u); };
    await w.open('f0.trb');
    assert.equal(w.diagnostics('f0.trb').length, 300);
    assert.ok(calls < 1000, `${calls} lookups`);
  });
});

describe('documents that are not on disk', () => {
  test('an unsaved document that runs a file can look up a word: nothing is read from a folder it does not have', async () => {
    const w = workspace({ 'helper.trb': 'Trebol []\ntyre: 6\n' });
    await w.start();
    const untitled = 'untitled:Untitled-1';
    await w.session.handle({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri: untitled, languageId: 'trebol', version: 1, text: 'Trebol []\ndo %helper.trb\nprint tyre\nimport %helper.trb\n' } } });
    await w.settled();
    const d = await w.session.handle({ jsonrpc: '2.0', id: 90, method: 'textDocument/definition', params: { textDocument: { uri: untitled }, position: { line: 2, character: 7 } } });
    assert.equal(d, false);
    const r = await w.session.handle({ jsonrpc: '2.0', id: 91, method: 'textDocument/references', params: { textDocument: { uri: untitled }, position: { line: 2, character: 7 } } });
    assert.equal(r, false);
    // a name that is taken, said of a document that is not on disk
    await w.session.handle({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri: 'untitled:Untitled-2', languageId: 'trebol', version: 1, text: 'Trebol []\nfoo: 7\nbar: 3\nprint foo\n' } } });
    await w.settled();
    const clash = await w.session.handle({ jsonrpc: '2.0', id: 92, method: 'textDocument/rename', params: { textDocument: { uri: 'untitled:Untitled-2' }, position: { line: 1, character: 0 }, newName: 'bar' } });
    assert.equal(clash, false);
    assert.match(w.sent.find(m => m.id === 92).error.message, /already defined in untitled:Untitled-2/);
    // a saved file that a word is looked up from, with the unsaved one open, still works
    await w.open('helper.trb');
    const there = await w.definition('helper.trb', 1, 0);
    assert.equal(there.uri, w.uri('helper.trb'));
  });
});
