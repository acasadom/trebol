// The add-on packages of addons/ are released with Trebol: each has Trebol's version, names its built module as
// "trebol", and ships only what it builds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addOns } from '../tools/build-addons.ts';

const ROOT = join(import.meta.dirname, '..');
const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string; workspaces: string[]; files: string[] };

test('every add-on package has Trebol\'s version and is one of its workspaces', () => {
  assert.deepEqual(root.workspaces, ['addons/*']);
  assert.ok(!root.files.includes('addons'), 'the trebol package does not carry the add-ons');
  const names = addOns();
  assert.ok(names.includes('paint'));
  for (const n of names) {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'addons', n, 'package.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(pkg['name'], `trebol-${n}`);
    assert.equal(pkg['version'], root.version, `addons/${n} has the version of trebol`);
    // its module is the built dist/<name>.js, or Trebol code next to dist/ that imports it (trebol-graph)
    const main = pkg['trebol'];
    assert.ok(main === `dist/${n}.js` || main === `${n}.trb`, `addons/${n} names dist/${n}.js or ${n}.trb: ${String(main)}`);
    assert.deepEqual(pkg['files'], main === `${n}.trb` ? [`${n}.trb`, 'dist'] : ['dist']);
    assert.equal(readFileSync(join(ROOT, 'addons', n, 'LICENSE'), 'utf8'), readFileSync(join(ROOT, 'LICENSE'), 'utf8'), `addons/${n} ships Trebol's license`);
  }
});

test('the release stages every add-on package after trebol', () => {
  const yml = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  for (const n of addOns()) assert.match(yml, new RegExp(`npm stage publish\\n\\s+working-directory: addons/${n}\\n`));
});
