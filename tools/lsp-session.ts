// The language server's logic: what each request of the Language Server Protocol answers, from the text of
// the open files (`lsp-analysis.ts`) and the words of the library. The framing is in `lsp-server.ts`.

import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { K, ctxFind, intern, spell, mold, text, type Ctx, type Cell, type OpaqueCell, type FuncDef, type NativeDef } from '../src/core/index.ts';
import { startHost, startUi } from '../src/host/index.ts';
import { analyze, wordAt, definitionOf, type Analysis, type Def } from './lsp-analysis.ts';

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

export class LspSession {
  private readonly docs = new Map<string, { text: string; a: Analysis }>();
  private lib: Promise<Ctx> | null = null;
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

  /** Answers a request or takes a notification. Returns true after `exit`. */
  async handle(msg: Message): Promise<boolean> {
    const reply = (result: unknown): void => {
      if (msg.id !== undefined) this.send({ jsonrpc: '2.0', id: msg.id, result });
    };
    const p = msg.params ?? {};
    switch (msg.method) {
      case 'initialize':
        reply({
          capabilities: {
            textDocumentSync: 1,
            documentSymbolProvider: true,
            definitionProvider: true,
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
        return true;
      case 'textDocument/didOpen':
        this.update(p.textDocument.uri, p.textDocument.text);
        break;
      case 'textDocument/didChange':
        this.update(p.textDocument.uri, p.contentChanges[p.contentChanges.length - 1].text);
        break;
      case 'textDocument/didClose':
        this.docs.delete(p.textDocument.uri);
        this.send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: p.textDocument.uri, diagnostics: [] } });
        break;
      case 'textDocument/documentSymbol':
        reply(this.symbols(p.textDocument.uri));
        break;
      case 'textDocument/definition':
        reply(await this.definition(p.textDocument.uri, p.position));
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

  private update(uri: string, text: string): void {
    const a = analyze(text);
    this.docs.set(uri, { text, a });
    const diagnostics = a.error === null ? [] : [{
      range: { start: { line: a.error.line, character: a.error.col }, end: { line: a.error.line, character: a.error.col + 1 } },
      severity: SEVERITY_ERROR,
      source: 'trebol',
      message: a.error.message,
    }];
    this.send({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } });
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
    const own = definitionOf(a, w.name, w.owner);
    if (own !== null) return { uri, range: rangeOf(own) };
    // not in this file: in a file it imports
    for (const rel of a.imports) {
      const target = pathToFileURL(resolve(dirname(fileURLToPath(uri)), rel)).href;
      const there = await this.analysisOf(target);
      const d = there === null ? null : definitionOf(there, w.name, '');
      if (d !== null) return { uri: target, range: rangeOf(d) };
    }
    return null;
  }

  /** A file the editor has open, or one read from disk. */
  private async analysisOf(uri: string): Promise<Analysis | null> {
    const open = this.docs.get(uri);
    if (open !== undefined) return open.a;
    try {
      return analyze(await readFile(fileURLToPath(uri), 'utf8'));
    } catch {
      return null;
    }
  }

  private async hover(uri: string, pos: { line: number; character: number }): Promise<unknown> {
    const a = this.docs.get(uri)?.a;
    if (a === undefined) return null;
    const w = wordAt(a, pos.line, pos.character);
    if (w === null) return null;
    const own = definitionOf(a, w.name, w.owner);
    let md: string | null = own === null ? null : describeDef(own);
    if (md === null && own === null) {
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
