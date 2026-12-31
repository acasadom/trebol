// The add-on packages of addons/ are released with Trebol: each has Trebol's version, names its built module as
// "trebol", and ships only what it builds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

// An add-on needs the host its own Trebol gives (install(host) came in with the add-ons), so it names that Trebol
// as a peer: npm refuses it next to an older trebol, and installs it alone for a page that loads Trebol from a CDN.
test('every add-on names its Trebol as an optional peer, so npm refuses it next to an older trebol', () => {
  const work = mkdtempSync(join(tmpdir(), 'trebol-peer-'));
  try {
    const [major, minor] = root.version.split('.').map(Number) as [number, number];
    const older = minor > 0 ? `${major}.${minor - 1}.0` : `${major - 1}.0.0`;
    const tarball = (name: string, pkg: Record<string, unknown>): string => {
      const dir = join(work, name);
      mkdirSync(dir);
      writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
      return join(dir, execFileSync('npm', ['pack', '-q', '--ignore-scripts'], { cwd: dir, encoding: 'utf8' }).trim());
    };
    const old = tarball('old', { name: 'trebol', version: older });
    for (const n of addOns()) {
      const { scripts: _, ...pkg } = JSON.parse(readFileSync(join(ROOT, 'addons', n, 'package.json'), 'utf8')) as Record<string, unknown>;
      assert.deepEqual(pkg['peerDependencies'], { trebol: `^${root.version}` }, `addons/${n} peers on trebol ^${root.version}`);
      assert.deepEqual(pkg['peerDependenciesMeta'], { trebol: { optional: true } });
      const addOn = tarball(n, { ...pkg, files: [] });
      const install = (...what: string[]) => {
        const app = mkdtempSync(join(work, 'app-'));
        writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'app', version: '1.0.0', private: true }));
        return spawnSync('npm', ['install', '--offline', '--no-audit', '--no-fund', ...what], { cwd: app, encoding: 'utf8' });
      };
      const next = install(old, addOn);
      assert.notEqual(next.status, 0, `npm refuses trebol-${n} next to trebol ${older}`);
      assert.match(next.stderr, /ERESOLVE/);
      assert.equal(install(addOn).status, 0, `npm installs trebol-${n} alone`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
