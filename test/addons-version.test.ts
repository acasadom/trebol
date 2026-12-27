// The add-on packages of addons/ are released with Trebol: each has Trebol's version, names its built module as
// "trebol", and ships only what it builds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string; workspaces: string[]; files: string[] };

test('every add-on package has Trebol\'s version and is one of its workspaces', () => {
  assert.deepEqual(root.workspaces, ['addons/*']);
  assert.ok(!root.files.includes('addons'), 'the trebol package does not carry the add-ons');
  const names = readdirSync(join(ROOT, 'addons'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  assert.ok(names.includes('paint'));
  for (const n of names) {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'addons', n, 'package.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(pkg['name'], `trebol-${n}`);
    assert.equal(pkg['version'], root.version, `addons/${n} has the version of trebol`);
    assert.equal(pkg['trebol'], `dist/${n}.js`);
    assert.deepEqual(pkg['files'], ['dist']);
  }
});

test('the release stages every add-on package after trebol', () => {
  const yml = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  for (const n of readdirSync(join(ROOT, 'addons'))) assert.match(yml, new RegExp(`npm stage publish\\n\\s+working-directory: addons/${n}\\n`));
});
