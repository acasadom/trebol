// The VS Code extension (editors/vscode) starts `trebol debug`. Its choice of
// which trebol to run is a plain function, tested here without VS Code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', 'editors', 'vscode');
const { adapterCommand } = createRequire(import.meta.url)(join(dir, 'adapter-command.js'));

const found = (...files: string[]) => (p: string) => files.includes(p);

test('the workspace trebol is used when the setting is empty', () => {
  const cli = join('/work/app', 'node_modules', 'trebol', 'dist', 'cli.js');
  const got = adapterCommand({ folders: ['/work/app'], extensionDir: '/ext/trebol', exists: found(cli), node: 'node' });
  assert.deepEqual(got, { command: 'node', args: [cli, 'debug'] });
});

test('the setting wins over the workspace', () => {
  const got = adapterCommand({ setting: '/opt/trebol/cli.js', folders: ['/work/app'], extensionDir: '/ext', exists: () => true, node: 'node' });
  assert.deepEqual(got, { command: 'node', args: ['/opt/trebol/cli.js', 'debug'] });
});

test('the extension finds the package it sits in', () => {
  const cli = join('/pkg/trebol/editors/vscode', '..', '..', 'dist', 'cli.js');
  const got = adapterCommand({ folders: [], extensionDir: '/pkg/trebol/editors/vscode', exists: found(cli), node: 'node' });
  assert.deepEqual(got, { command: 'node', args: [cli, 'debug'] });
});

test('nothing found: an error that says what to do', () => {
  assert.match(adapterCommand({ folders: ['/w'], extensionDir: '/e', exists: () => false }).error, /npm install trebol/);
  assert.match(adapterCommand({ setting: '/nope.js', folders: [], extensionDir: '/e', exists: () => false }).error, /does not exist/);
});

test('package.json declares the debugger, its entry point and the files it needs', () => {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  assert.equal(pkg.contributes.debuggers[0].type, 'trebol');
  assert.deepEqual(pkg.contributes.breakpoints, [{ language: 'trebol' }]);
  assert.equal(pkg.contributes.debuggers[0].configurationAttributes.launch.required[0], 'program');
  assert.equal(pkg.main, './extension.js');
  readFileSync(join(dir, pkg.main));
});

test('the adapter is started as plain node even though VS Code runs it from Electron', () => {
  assert.match(readFileSync(join(dir, 'extension.js'), 'utf8'), /ELECTRON_RUN_AS_NODE: '1'/);
});

test('the language server is started from the same trebol with the lsp command', () => {
  const cli = join('/work/app', 'node_modules', 'trebol', 'dist', 'cli.js');
  const got = adapterCommand({ subcommand: 'lsp', folders: ['/work/app'], extensionDir: '/ext', exists: found(cli), node: 'node' });
  assert.deepEqual(got, { command: 'node', args: [cli, 'lsp'] });
});

test('the language server is started as plain node too, and the extension wakes up on a Trebol file', () => {
  assert.match(readFileSync(join(dir, 'language-server.js'), 'utf8'), /ELECTRON_RUN_AS_NODE: '1'/);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  assert.ok(pkg.activationEvents.includes('onLanguage:trebol'));
});

test('the small client talks to the real server: a request, an answer, a notification', async () => {
  const { rpc } = createRequire(import.meta.url)(join(dir, 'lsp-rpc.js'));
  const { spawn } = await import('node:child_process');
  const cli = join(import.meta.dirname, '..', 'tools', 'cli.ts');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', cli, 'lsp'], { stdio: ['pipe', 'pipe', 'inherit'] });
  try {
    const told: Array<{ method: string; params: any }> = [];
    const server = rpc(child, (method: string, params: any) => told.push({ method, params }));
    const init = await server.request('initialize', { capabilities: {} });
    assert.equal(init.capabilities.hoverProvider, true);
    server.notify('textDocument/didOpen', { textDocument: { uri: 'file:///x.trb', text: 'a: [' } });
    const symbols = await server.request('textDocument/documentSymbol', { textDocument: { uri: 'file:///x.trb' } });
    assert.deepEqual(symbols, []);
    // the diagnostics follow the answer, once the edits stop
    for (let i = 0; i < 100 && told.length === 0; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(told[0]!.method, 'textDocument/publishDiagnostics');
    assert.equal(told[0]!.params.diagnostics.length, 1);
    await assert.rejects(server.request('no/such', {}), /Method not found/);
  } finally {
    child.kill();
  }
});

test('npm run vsix packs the extension; the folder it writes to is not published or committed', () => {
  const root = join(dir, '..', '..');
  const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;
  assert.match(scripts.vsix, /vsce@[\d.]+ package/);
  assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /^vsix\/$/m);
  const files: string[] = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).files;
  assert.ok(!files.includes('vsix'));
});

test('a folder that is not trusted is not looked in: its node_modules could run anything', () => {
  const cli = '/work/app/node_modules/trebol/dist/cli.js';
  for (const subcommand of ['debug', 'lsp'] as const) {
    const got = adapterCommand({ subcommand, folders: ['/work/app'], extensionDir: '/ext', trusted: false, exists: found(cli), node: 'node' });
    assert.match(got.error, /not trusted/);
    const own = '/pkg/trebol/dist/cli.js';
    assert.deepEqual(adapterCommand({ subcommand, folders: ['/work/app'], extensionDir: '/pkg/trebol/editors/vscode', trusted: false, exists: found(cli, own), node: 'node' }),
      { command: 'node', args: [own, subcommand] });
    assert.deepEqual(adapterCommand({ subcommand, setting: '/opt/cli.js', folders: ['/work/app'], extensionDir: '/ext', trusted: false, exists: () => true, node: 'node' }),
      { command: 'node', args: ['/opt/cli.js', subcommand] });
  }
});

test('the extension says it works only in part in a folder not trusted, and both servers ask whether it is', () => {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  assert.equal(pkg.capabilities.untrustedWorkspaces.supported, 'limited');
  assert.deepEqual(pkg.capabilities.untrustedWorkspaces.restrictedConfigurations, ['trebol.debug.runtime']);
  for (const file of ['extension.js', 'language-server.js']) assert.match(readFileSync(join(dir, file), 'utf8'), /trusted: vscode\.workspace\.isTrusted/);
});
