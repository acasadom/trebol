// The add-on packages of addons/ are released with Trebol: each has Trebol's version, names its built module as
// "trebol", and ships only what it builds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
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
// npm refuses only when it can see a trebol that fits, as on npmjs.com: offline, with none in its cache, it warns and
// installs. So the installs below ask a registry of this test's own, which has the older trebol and this one, with
// a cache and a config of their own.
test('every add-on names its Trebol as an optional peer, so npm refuses it next to an older trebol', async () => {
  const work = mkdtempSync(join(tmpdir(), 'trebol-peer-'));
  const [major, minor] = root.version.split('.').map(Number) as [number, number];
  const older = minor > 0 ? `${major}.${minor - 1}.0` : `${major - 1}.0.0`;
  const tarball = (name: string, pkg: Record<string, unknown>): string => {
    const dir = join(work, name);
    mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
    return join(dir, execFileSync('npm', ['pack', '-q', '--ignore-scripts'], { cwd: dir, encoding: 'utf8' }).trim());
  };
  const trebols = new Map([older, root.version].map((v) => [v, readFileSync(tarball(`trebol-${v}`, { name: 'trebol', version: v }))]));
  const server = createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const file = /^\/trebol\/-\/trebol-(.+)\.tgz$/.exec(req.url ?? '');
    if (req.url === '/trebol') {
      const versions = Object.fromEntries([...trebols].map(([v, tgz]) => [v, {
        name: 'trebol', version: v,
        dist: { tarball: `${base}/trebol/-/trebol-${v}.tgz`, integrity: `sha512-${createHash('sha512').update(tgz).digest('base64')}` },
      }]));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ name: 'trebol', 'dist-tags': { latest: root.version }, versions }));
    } else if (file && trebols.has(file[1]!)) {
      res.end(trebols.get(file[1]!));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const config = join(work, 'npmrc');
  const globalConfig = join(work, 'npmrc-global');
  writeFileSync(config, '');
  writeFileSync(globalConfig, '');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_/i.test(k)));
  try {
    for (const n of addOns()) {
      const { scripts: _, ...pkg } = JSON.parse(readFileSync(join(ROOT, 'addons', n, 'package.json'), 'utf8')) as Record<string, unknown>;
      assert.deepEqual(pkg['peerDependencies'], { trebol: `^${root.version}` }, `addons/${n} peers on trebol ^${root.version}`);
      assert.deepEqual(pkg['peerDependenciesMeta'], { trebol: { optional: true } });
      const addOn = tarball(n, { ...pkg, files: [] });
      const install = async (...what: string[]) => {
        const app = mkdtempSync(join(work, 'app-'));
        writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'app', version: '1.0.0', private: true }));
        const args = ['install', '--registry', registry, '--cache', join(app, '.cache'), '--userconfig', config,
          '--globalconfig', globalConfig, '--no-audit', '--no-fund', '--no-update-notifier', ...what];
        return new Promise<{ status: number | null; out: string }>((done) =>
          execFile('npm', args, { cwd: app, env, encoding: 'utf8' }, (err, stdout, stderr) =>
            done({ status: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: stdout + stderr })));
      };
      const next = await install(`trebol@${older}`, addOn);
      assert.notEqual(next.status, 0, `npm refuses trebol-${n} next to trebol ${older}:\n${next.out}`);
      assert.match(next.out, /ERESOLVE/);
      const alone = await install(addOn);
      assert.equal(alone.status, 0, `npm installs trebol-${n} alone:\n${alone.out}`);
    }
  } finally {
    server.close();
    rmSync(work, { recursive: true, force: true });
  }
});
