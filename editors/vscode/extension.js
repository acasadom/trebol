// Starts Trebol's debug adapter (`trebol debug`, the Debug Adapter Protocol on stdio) and its language
// server (`trebol lsp`) for VS Code. Both live in the trebol package.

const vscode = require('vscode');
const { adapterCommand } = require('./adapter-command.js');
const { activateLanguageServer } = require('./language-server.js');

const factory = {
  createDebugAdapterDescriptor() {
    const found = adapterCommand({
      setting: vscode.workspace.getConfiguration('trebol').get('debug.runtime') || undefined,
      folders: (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath),
      extensionDir: __dirname,
    trusted: vscode.workspace.isTrusted,
    });
    if ('error' in found) throw new Error(found.error);
    // The extension host is VS Code's own Electron: as a command it needs this to behave as plain node.
    return new vscode.DebugAdapterExecutable(found.command, found.args, { env: { ELECTRON_RUN_AS_NODE: '1' } });
  },
};

/** Fills a launch configuration the user left short (F5 with no launch.json): the open .trb file. */
const configs = {
  resolveDebugConfiguration(_folder, config) {
    if (!config.type && !config.request && !config.name) {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== 'trebol') return undefined;
      return { type: 'trebol', request: 'launch', name: 'Debug this file', program: '${file}' };
    }
    if (!config.program) {
      vscode.window.showErrorMessage('The Trebol launch configuration needs a "program": the .trb file to run.');
      return undefined;
    }
    return config;
  },
};

function activate(context) {
  activateLanguageServer(context);
  context.subscriptions.push(
    vscode.debug.registerDebugAdapterDescriptorFactory('trebol', factory),
    vscode.debug.registerDebugConfigurationProvider('trebol', configs),
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
