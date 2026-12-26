// Trebol's language server in VS Code: starts `trebol lsp` and turns what it answers into VS Code's
// diagnostics, outline, go to definition, references, rename, hover and completion. The server keeps the analysis; this is
// the thin client (no dependency, so the extension stays a folder to copy).

const vscode = require('vscode');
const { spawn } = require('node:child_process');
const { adapterCommand } = require('./adapter-command.js');
const { rpc } = require('./lsp-rpc.js');

const SELECTOR = { language: 'trebol' };

const toPosition = p => new vscode.Position(p.line, p.character);
const toRange = r => new vscode.Range(toPosition(r.start), toPosition(r.end));
const fromPosition = p => ({ line: p.line, character: p.character });

/** The kinds the server sends, as VS Code names them. */
const SYMBOL_KINDS = { 12: vscode.SymbolKind.Function, 13: vscode.SymbolKind.Variable };
const COMPLETION_KINDS = { 3: vscode.CompletionItemKind.Function, 6: vscode.CompletionItemKind.Variable };

function startServer(context, log) {
  const found = adapterCommand({
    setting: vscode.workspace.getConfiguration('trebol').get('debug.runtime') || undefined,
    folders: (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath),
    extensionDir: __dirname,
    trusted: vscode.workspace.isTrusted,
    subcommand: 'lsp',
  });
  if ('error' in found) {
    log.appendLine(found.error);
    return null;
  }
  const child = spawn(found.command, found.args, { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.on('data', d => log.appendLine(String(d)));
  child.on('error', e => log.appendLine(`The language server did not start: ${e.message}`));
  const diagnostics = vscode.languages.createDiagnosticCollection('trebol');
  const server = rpc(child, (method, params) => {
    if (method !== 'textDocument/publishDiagnostics') return;
    diagnostics.set(vscode.Uri.parse(params.uri), params.diagnostics.map(d => {
      const out = new vscode.Diagnostic(toRange(d.range), d.message, d.severity === 2 ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error);
      out.source = d.source;
      return out;
    }));
  });
  context.subscriptions.push(diagnostics, { dispose: () => { child.kill(); } });
  return server;
}

function activateLanguageServer(context, log) {
  if (log === undefined) {
    log = vscode.window.createOutputChannel('Trebol');
    context.subscriptions.push(log);
  }
  const server = startServer(context, log);
  if (server === null) {
    // in a folder not yet trusted the server waits: trusting it starts the server
    if (!vscode.workspace.isTrusted) context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => activateLanguageServer(context, log)));
    return;
  }
  const quiet = promise => promise.catch(e => {
    log.appendLine(String(e.message ?? e));
    return null;
  });
  const ask = (method, doc, position) => quiet(server.request(method, {
    textDocument: { uri: doc.uri.toString() },
    ...(position ? { position: fromPosition(position) } : {}),
  }));

  const isTrebol = doc => doc.languageId === 'trebol';
  const open = doc => {
    if (isTrebol(doc)) server.notify('textDocument/didOpen', { textDocument: { uri: doc.uri.toString(), languageId: 'trebol', version: doc.version, text: doc.getText() } });
  };
  server.request('initialize', {
    processId: process.pid,
    rootUri: null,
    workspaceFolders: (vscode.workspace.workspaceFolders ?? []).map(f => ({ uri: f.uri.toString(), name: f.name })),
    capabilities: {},
  }).then(() => {
    server.notify('initialized', {});
    vscode.workspace.textDocuments.forEach(open);
  }, e => log.appendLine(String(e.message ?? e)));

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(open),
    vscode.workspace.onDidChangeTextDocument(e => {
      if (isTrebol(e.document)) server.notify('textDocument/didChange', { textDocument: { uri: e.document.uri.toString(), version: e.document.version }, contentChanges: [{ text: e.document.getText() }] });
    }),
    vscode.workspace.onDidCloseTextDocument(doc => {
      if (isTrebol(doc)) server.notify('textDocument/didClose', { textDocument: { uri: doc.uri.toString() } });
    }),
    vscode.languages.registerDocumentSymbolProvider(SELECTOR, {
      async provideDocumentSymbols(doc) {
        const list = (await ask('textDocument/documentSymbol', doc)) ?? [];
        return list.map(s => new vscode.DocumentSymbol(s.name, s.detail ?? '', SYMBOL_KINDS[s.kind] ?? vscode.SymbolKind.Variable, toRange(s.range), toRange(s.selectionRange)));
      },
    }),
    vscode.languages.registerDefinitionProvider(SELECTOR, {
      async provideDefinition(doc, position) {
        const r = await ask('textDocument/definition', doc, position);
        return r ? new vscode.Location(vscode.Uri.parse(r.uri), toRange(r.range)) : null;
      },
    }),
    vscode.languages.registerReferenceProvider(SELECTOR, {
      async provideReferences(doc, position, context) {
        const list = (await server.request('textDocument/references', {
          textDocument: { uri: doc.uri.toString() }, position: fromPosition(position), context: { includeDeclaration: context.includeDeclaration },
        }).catch(() => [])) ?? [];
        return list.map(r => new vscode.Location(vscode.Uri.parse(r.uri), toRange(r.range)));
      },
    }),
    vscode.languages.registerRenameProvider(SELECTOR, {
      async prepareRename(doc, position) {
        const r = await ask('textDocument/prepareRename', doc, position);
        if (!r) throw new Error('Only a word defined in this project can be renamed.');
        return { range: toRange(r.range), placeholder: r.placeholder };
      },
      async provideRenameEdits(doc, position, newName) {
        const r = await server.request('textDocument/rename', { textDocument: { uri: doc.uri.toString() }, position: fromPosition(position), newName });
        const edit = new vscode.WorkspaceEdit();
        for (const [uri, edits] of Object.entries(r.changes)) {
          for (const e of edits) edit.replace(vscode.Uri.parse(uri), toRange(e.range), e.newText);
        }
        return edit;
      },
    }),
    vscode.languages.registerHoverProvider(SELECTOR, {
      async provideHover(doc, position) {
        const r = await ask('textDocument/hover', doc, position);
        return r ? new vscode.Hover(new vscode.MarkdownString(r.contents.value)) : null;
      },
    }),
    vscode.languages.registerCompletionItemProvider(SELECTOR, {
      async provideCompletionItems(doc, position) {
        const list = (await ask('textDocument/completion', doc, position)) ?? [];
        return list.map(i => new vscode.CompletionItem(i.label, COMPLETION_KINDS[i.kind] ?? vscode.CompletionItemKind.Variable));
      },
    }),
  );
}

module.exports = { activateLanguageServer };
