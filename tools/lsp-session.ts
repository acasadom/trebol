// The language server's logic: what each request of the Language Server Protocol answers, from the text of
// the open files (`lsp-analysis.ts`) and the words of the library. The framing is in `lsp-server.ts`.

import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { K, ctxFind, intern, spell, mold, text, type Ctx, type Cell, type OpaqueCell, type FuncDef, type NativeDef } from '../src/core/index.ts';
import { startHost, startUi, runSource, TEST_SOURCE } from '../src/host/index.ts';
import { analyze, wordAt, sameWord, type Analysis, type Def } from './lsp-analysis.ts';
import { renameClash } from './lsp-rename.ts';
import { findDef, resolveWord, referencesAt, isWordName, importUri, type Files } from './lsp-refs.ts';

export interface Message {
  readonly jsonrpc: '2.0';
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: any;
}

// The kinds of the protocol that this server uses.
const SYMBOL_FUNCTION = 12;
const SYMBOL_VARIABLE = 13;
const COMPLETION_FUNCTION = 3;
const COMPLETION_VARIABLE = 6;
const SEVERITY_ERROR = 1;
const SEVERITY_WARNING = 2;
const DIAGNOSTICS_DELAY_MS = 40;
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', '.git', '_build', '_site']);

export class LspSession implements Files {
  private readonly docs = new Map<string, { text: string; a: Analysis }>();
  private roots: string[] = [];
  /** Files read from disk during one message: the same file is not read and analysed again for each word. */
  private disk = new Map<string, Promise<Analysis | null>>();
  /** The `.trb` files on disk under the workspace folders, scanned once per message. */
  private scanned: Promise<string[]> | null = null;
  /** For each file, the files that run it with `do`, made once per message. */
  private runnersOf: Promise<Map<string, string[]>> | null = null;
  /** The diagnostics of the open files are made after the answer, once the edits stop; a newer edit cancels the run. */
  private diagTimer: ReturnType<typeof setTimeout> | null = null;
  private diagRun: Promise<void> = Promise.resolve();
  private diagGeneration = 0;
  private lib: Promise<Ctx> | null = null;
  private testWords: Promise<Set<string>> | null = null;
  private shut = false;

  private readonly send: (msg: object) => void;

  constructor(send: (msg: object) => void) {
    this.send = send;
  }

  /** The library the files are written against: every word a program has before it defines its own. */
  private library(): Promise<Ctx> {
    this.lib ??= (async () => {
      const host = startHost({ onError: () => {} });
      await startUi(host);
      return host.rt.lib;
    })();
    return this.lib;
  }

  /** The words only a screen test file has (`click`, `serve`, `see`...): the ones its import of the test words adds. */
  private tests(): Promise<Set<string>> {
    this.testWords ??= (async () => {
      const host = startHost({ onError: () => {} });
      await startUi(host);
      const before = new Set(host.rt.user.keys.map(k => spell(k)));
      await runSource(host, `import ${TEST_SOURCE}`);
      return new Set(host.rt.user.keys.map(k => spell(k)).filter(k => !before.has(k)));
    })();
    return this.testWords;
  }

  /** Reads a text with the library at hand, to tell a word that calls a function from one that holds a value. */
  private async read(text: string): Promise<Analysis> {
    const lib = await this.library();
    return analyze(text, name => {
      const i = ctxFind(lib, intern(name));
      return i >= 0 && isFunction(lib.vals[i]!);
    });
  }

  /** Answers a request or takes a notification. Returns true after `exit`. */
  async handle(msg: Message): Promise<boolean> {
    const reply = (result: unknown): void => {
      if (msg.id !== undefined) this.send({ jsonrpc: '2.0', id: msg.id, result });
    };
    const p = msg.params ?? {};
    this.disk.clear();
    this.scanned = null;
    this.runnersOf = null;
    try {
      return await this.dispatch(msg, p, reply);
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e;
      if (msg.id !== undefined) this.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32803, message: e.message } });
      return false;
    }
  }

  private async dispatch(msg: Message, p: any, reply: (result: unknown) => void): Promise<boolean> {
    switch (msg.method) {
      case 'initialize':
        this.roots = [...(p.workspaceFolders ?? []).map((f: { uri: string }) => f.uri), ...(p.rootUri ? [p.rootUri] : [])];
        reply({
          capabilities: {
            textDocumentSync: 1,
            documentSymbolProvider: true,
            definitionProvider: true,
            referencesProvider: true,
            renameProvider: { prepareProvider: true },
            hoverProvider: true,
            completionProvider: {},
          },
          serverInfo: { name: 'trebol' },
        });
        break;
      case 'shutdown':
        this.shut = true;
        reply(null);
        break;
      case 'exit':
        this.stopDiagnosing();
        return true;
      case 'textDocument/didOpen':
        this.docs.set(p.textDocument.uri, { text: p.textDocument.text, a: await this.read(p.textDocument.text) });
        this.diagnoseSoon();
        break;
      case 'textDocument/didChange': {
        const text = p.contentChanges[p.contentChanges.length - 1].text;
        this.docs.set(p.textDocument.uri, { text, a: await this.read(text) });
        this.diagnoseSoon();
        break;
      }
      case 'textDocument/didClose':
        this.docs.delete(p.textDocument.uri);
        this.send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: p.textDocument.uri, diagnostics: [] } });
        this.diagnoseSoon();
        break;
      case 'textDocument/documentSymbol':
        reply(this.symbols(p.textDocument.uri));
        break;
      case 'textDocument/definition':
        reply(await this.definition(p.textDocument.uri, p.position));
        break;
      case 'textDocument/references':
        reply(await this.references(p.textDocument.uri, p.position, p.context?.includeDeclaration !== false));
        break;
      case 'textDocument/prepareRename':
        reply(await this.prepareRename(p.textDocument.uri, p.position));
        break;
      case 'textDocument/rename':
        reply(await this.rename(p.textDocument.uri, p.position, p.newName));
        break;
      case 'textDocument/hover':
        reply(await this.hover(p.textDocument.uri, p.position));
        break;
      case 'textDocument/completion':
        reply(await this.completion(p.textDocument.uri));
        break;
      default:
        // an unknown request still gets an answer, so the client does not wait for it
        if (msg.id !== undefined && msg.method !== undefined) {
          this.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
        }
    }
    return false;
  }

  get shutDown(): boolean {
    return this.shut;
  }

  /** Tells the editor what is wrong in every open file: a file that does not load, and words nothing defines.
   * All of them, because a change in one file can define or remove a word another one uses. */
  private diagnoseSoon(): void {
    this.diagGeneration++;
    if (this.diagTimer !== null) clearTimeout(this.diagTimer);
    this.diagTimer = setTimeout(() => {
      this.diagTimer = null;
      const mine = this.diagGeneration;
      this.diagRun = this.diagnoseAll(mine).catch(() => {});
    }, DIAGNOSTICS_DELAY_MS);
    this.diagTimer.unref();
  }

  private stopDiagnosing(): void {
    this.diagGeneration++;
    if (this.diagTimer !== null) clearTimeout(this.diagTimer);
    this.diagTimer = null;
  }

  /** Resolves when the diagnostics asked for so far have been sent (or cancelled by a newer edit). */
  async settled(): Promise<void> {
    while (this.diagTimer !== null) await new Promise(r => setTimeout(r, DIAGNOSTICS_DELAY_MS));
    await this.diagRun;
  }

  private async diagnoseAll(generation: number): Promise<void> {
    for (const [uri, { a }] of [...this.docs]) {
      if (generation !== this.diagGeneration) return;
      const diagnostics: object[] = [];
      if (a.error !== null) {
        diagnostics.push({
          range: { start: { line: a.error.line, character: a.error.col }, end: { line: a.error.line, character: a.error.col + 1 } },
          severity: SEVERITY_ERROR, source: 'trebol', message: a.error.message,
        });
      } else if (a.program) {
        const lib = await this.library();
        const tests = uri.endsWith('.test.trb') ? await this.tests() : new Set<string>();
        // a word is looked up once for each function it stands in, however many times it is written there
        const found = new Map<string, boolean>();
        const defined = async (name: string, owner: string): Promise<boolean> => {
          const key = `${owner}\0${name}`;
          let f = found.get(key);
          if (f === undefined) {
            f = await findDef(this, uri, a, name, owner) !== null;
            found.set(key, f);
          }
          return f;
        };
        for (const r of a.refs) {
          if (generation !== this.diagGeneration) return;
          if (!r.code || ctxFind(lib, intern(r.name)) >= 0 || tests.has(r.name) || await defined(r.name, r.owner)) continue;
          diagnostics.push({ range: rangeOf(r), severity: SEVERITY_WARNING, source: 'trebol', message: `${r.name} has no value here: nothing in the library or this file's imports defines it.` });
        }
      }
      this.send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } });
    }
  }

  /** The files of the project: the open ones and every `.trb` under the workspace folders. */
  async all(): Promise<string[]> {
    this.scanned ??= this.scan();
    return [...new Set([...this.docs.keys(), ...(await this.scanned)])];
  }

  async runners(uri: string): Promise<string[]> {
    this.runnersOf ??= this.runnerMap();
    return (await this.runnersOf).get(uri) ?? [];
  }

  private async runnerMap(): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    for (const file of await this.all()) {
      const a = await this.analysisOf(file);
      for (const rel of a?.runs ?? []) {
        const target = importUri(file, rel);
        const list = map.get(target);
        if (list === undefined) map.set(target, [file]);
        else if (!list.includes(file)) list.push(file);
      }
    }
    return map;
  }

  private async scan(): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let list;
      try {
        list = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of list) {
        if (e.isDirectory()) {
          if (!SKIPPED_FOLDERS.has(e.name) && !e.name.startsWith('.')) await walk(join(dir, e.name));
        } else if (e.name.endsWith('.trb')) {
          found.push(pathToFileURL(join(dir, e.name)).href);
        }
      }
    };
    for (const r of this.roots) await walk(fileURLToPath(r));
    return found;
  }

  private symbols(uri: string): unknown[] {
    const a = this.docs.get(uri)?.a;
    if (a === undefined) return [];
    return a.defs.filter(d => d.owner === '' && d.kind !== 'parameter').map(d => {
      const range = rangeOf(d);
      return { name: d.name, kind: d.kind === 'function' ? SYMBOL_FUNCTION : SYMBOL_VARIABLE, range, selectionRange: range, ...(d.spec !== undefined ? { detail: d.spec } : {}) };
    });
  }

  private async definition(uri: string, pos: { line: number; character: number }): Promise<unknown> {
    const a = this.docs.get(uri)?.a;
    if (a === undefined) return null;
    const w = wordAt(a, pos.line, pos.character);
    if (w === null) return null;
    const found = await resolveWord(this, uri, a, w);
    return found === null ? null : { uri: found.uri, range: rangeOf(found.def) };
  }

  private async references(uri: string, pos: { line: number; character: number }, declaration: boolean): Promise<unknown[]> {
    const a = this.docs.get(uri)?.a;
    if (a === undefined) return [];
    const r = await referencesAt(this, uri, a, pos.line, pos.character);
    if (r === null) return [];
    const out: unknown[] = [];
    for (const w of r.places) {
      const there = await this.analysisOf(w.uri);
      const isDef = there?.defs.some(d => d.line === w.line && d.col === w.col) ?? false;
      if (declaration || !isDef) out.push({ uri: w.uri, range: rangeOf(w) });
    }
    return out;
  }

  /** Only a word the project defines can be renamed: the words of the library are not ours to change. */
  private async prepareRename(uri: string, pos: { line: number; character: number }): Promise<unknown> {
    const a = this.docs.get(uri)?.a;
    if (a === undefined) return null;
    const r = await referencesAt(this, uri, a, pos.line, pos.character);
    const here = r?.places.find(w => w.uri === uri && w.line === pos.line && pos.character >= w.col && pos.character <= w.col + w.length);
    if (r === null || r.target === null || here === undefined) return null;
    return { range: rangeOf(here), placeholder: r.name };
  }

  private async rename(uri: string, pos: { line: number; character: number }, newName: string): Promise<unknown> {
    const a = this.docs.get(uri)?.a;
    if (a === undefined) return null;
    if (!isWordName(newName)) return this.fail(`"${newName}" is not a word.`);
    const r = await referencesAt(this, uri, a, pos.line, pos.character);
    if (r === null || r.target === null) return this.fail('Only a word defined in this project can be renamed.');
    if (!sameWord(r.name, newName)) {
      const lib = await this.library();
      const clash = await renameClash(this, r.name, r.target, r.places, newName, ctxFind(lib, intern(newName)) >= 0);
      if (clash !== null) return this.fail(clash);
    }
    const changes: Record<string, object[]> = {};
    for (const w of r.places) (changes[w.uri] ??= []).push({ range: rangeOf(w), newText: newName });
    return { changes };
  }

  private fail(message: string): never {
    throw new RequestFailed(message);
  }

  /** A file the editor has open, or one read from disk. */
  async analysisOf(uri: string): Promise<Analysis | null> {
    const open = this.docs.get(uri);
    if (open !== undefined) return open.a;
    if (!uri.startsWith('file:')) return null;
    let read = this.disk.get(uri);
    if (read === undefined) {
      read = readFile(fileURLToPath(uri), 'utf8').then(text => this.read(text), () => null);
      this.disk.set(uri, read);
    }
    return read;
  }

  private async hover(uri: string, pos: { line: number; character: number }): Promise<unknown> {
    const a = this.docs.get(uri)?.a;
    if (a === undefined) return null;
    const w = wordAt(a, pos.line, pos.character);
    if (w === null) return null;
    const own = await resolveWord(this, uri, a, w);
    let md: string | null = own === null ? null : describeDef(own.def);
    if (own === null) {
      const lib = await this.library();
      const i = ctxFind(lib, intern(w.name));
      if (i >= 0) md = describeLib(w.name, lib.vals[i]!);
    }
    return md === null ? null : { contents: { kind: 'markdown', value: md } };
  }

  private async completion(uri: string): Promise<unknown[]> {
    const lib = await this.library();
    const items = new Map<string, number>();
    lib.keys.forEach((k, i) => items.set(spell(k), isFunction(lib.vals[i]!) ? COMPLETION_FUNCTION : COMPLETION_VARIABLE));
    for (const d of this.docs.get(uri)?.a.defs ?? []) items.set(d.name, d.kind === 'function' ? COMPLETION_FUNCTION : COMPLETION_VARIABLE);
    return [...items].map(([label, kind]) => ({ label, kind }));
  }
}

/** A request that cannot be done, with the reason the editor shows. */
export class RequestFailed extends Error {}

const isFunction = (c: Cell): boolean => c.t === K.Native || c.t === K.Function || c.t === K.Op;

const rangeOf = (d: { line: number; col: number; length: number }) =>
  ({ start: { line: d.line, character: d.col }, end: { line: d.line, character: d.col + d.length } });

function describeDef(d: Def): string | null {
  if (d.kind === 'function') return `\`\`\`trebol\n${d.name}: func ${d.spec}\n\`\`\`${d.doc !== undefined ? `\n\n${d.doc}` : ''}`;
  return `${d.kind === 'parameter' ? 'Parameter' : 'Word'} \`${d.name}\``;
}

function describeLib(name: string, v: Cell): string | null {
  if (v.t === K.Op) return `\`${name}\` is an operator.`;
  if (v.t === K.Native || v.t === K.Function) {
    const def = (v as OpaqueCell).p as FuncDef | NativeDef;
    const spec = mold(def.specBlock);
    const doc = def.specBlock.s.data.find(c => c.t === K.String);
    const first = doc !== undefined && doc.t === K.String ? text(doc) : null;
    return `\`\`\`trebol\n${name}: ${v.t === K.Native ? 'native' : 'func'} ${spec}\n\`\`\`${first !== null ? `\n\n${first}` : ''}`;
  }
  return null;
}
