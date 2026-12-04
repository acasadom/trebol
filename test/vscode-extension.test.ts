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
