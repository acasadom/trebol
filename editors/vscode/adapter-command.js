// Finds how to start a Trebol server of the editor: the debug adapter (`trebol debug`) or the language server (`trebol lsp`). No dependency on
// the `vscode` module, so a test can run it.

const path = require('node:path');
const fs = require('node:fs');

/**
 * The command that starts the adapter or the server (`subcommand`, `debug` unless said), or an error text for the user.
 * Looks, in order, at: the `trebol.debug.runtime` setting (a path to trebol's
 * cli.js), `node_modules/trebol` of each workspace folder, and the package this
 * extension sits in (editors/vscode of an installed trebol). A folder the user has
 * not trusted (`trusted: false`) is not looked in: its node_modules could run anything
 * the moment a .trb file opens.
 *
 * @param {{ subcommand?: 'debug' | 'lsp', setting?: string, folders: string[], extensionDir: string, trusted?: boolean, exists?: (p: string) => boolean, node?: string }} where
 * @returns {{ command: string, args: string[] } | { error: string }}
 */
function adapterCommand(where) {
  const exists = where.exists ?? fs.existsSync;
  const node = where.node ?? process.execPath;
  const candidates = [];
  if (where.setting) candidates.push(where.setting);
  const trusted = where.trusted ?? true;
  if (trusted) for (const folder of where.folders) candidates.push(path.join(folder, 'node_modules', 'trebol', 'dist', 'cli.js'));
  candidates.push(path.join(where.extensionDir, '..', '..', 'dist', 'cli.js'));
  for (const file of candidates) if (exists(file)) return { command: node, args: [file, where.subcommand ?? 'debug'] };
  return {
    error: where.setting
      ? `The "trebol.debug.runtime" setting points to ${where.setting}, which does not exist.`
      : !trusted
      ? 'This folder is not trusted, so the trebol in its node_modules is not run. Trust the folder, or set "trebol.debug.runtime" in your user settings to the path of trebol/dist/cli.js.'
      : 'Trebol is not installed in this workspace. Run "npm install trebol" in the project folder, or set "trebol.debug.runtime" to the path of trebol/dist/cli.js.',
  };
}

module.exports = { adapterCommand };
