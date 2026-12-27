// The CI workflows run third-party code with the repository's token: every action is pinned to a
// commit, every downloaded binary is checked against its digest, and write permissions sit only on
// the job that needs them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', '.github', 'workflows');
const files = readdirSync(dir).filter((f) => f.endsWith('.yml'));
const read = (f: string) => readFileSync(join(dir, f), 'utf8');

// Lines of the top-level `permissions:` block (before `jobs:`), or null when there is none.
function topPermissions(text: string): string[] | null {
  const head = text.slice(0, text.indexOf('\njobs:'));
  const m = /^permissions:\n((?:  .*\n?)*)/m.exec(head);
  return m ? m[1].split('\n').map((l) => l.trim()).filter(Boolean) : null;
}

test('workflows exist', () => {
  assert.deepEqual(files.sort(), ['check.yml', 'release.yml', 'site.yml', 'vsix.yml']);
});

test('every action is pinned to a full commit SHA', () => {
  for (const f of files) {
    for (const line of read(f).split('\n')) {
      const m = /^\s*(?:-\s+)?uses:\s*(\S+)/.exec(line);
      if (!m) continue;
      assert.match(m[1], /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${f}: ${line.trim()}`);
    }
  }
});

test('every workflow sets top-level permissions', () => {
  for (const f of files) assert.ok(topPermissions(read(f)), `${f} has no top-level permissions`);
});

test('only vsix.yml writes at the top level, and no workflow mints an OIDC token there', () => {
  for (const f of files) {
    const perms = topPermissions(read(f))!;
    const writes = perms.filter((p) => p.endsWith(': write'));
    assert.deepEqual(writes, f === 'vsix.yml' ? ['contents: write'] : [], f);
  }
});

test('id-token and pages are granted only on the job that publishes', () => {
  const site = read('site.yml');
  const deploy = site.slice(site.indexOf('\n  deploy:'));
  assert.match(deploy, /permissions:\n\s+pages: write\n\s+id-token: write/);
  assert.doesNotMatch(site.slice(0, site.indexOf('\n  deploy:')), /id-token|pages: write/);

  const release = read('release.yml');
  const stage = release.indexOf('\n  stage:');
  assert.ok(stage > 0);
  assert.doesNotMatch(release.slice(0, stage), /id-token/, 'the check job gets no publish token');
  assert.match(release.slice(stage), /needs: check/);
  assert.match(release.slice(stage), /id-token: write/);
  assert.match(release.slice(stage), /npm ci --ignore-scripts/);
  assert.doesNotMatch(release.slice(stage), /npm run check/);
});

test('the Rebol 3 download is checked against its sha256 before it runs', () => {
  const check = read('check.yml');
  assert.match(check, /R3_SHA256: [0-9a-f]{64}/);
  assert.doesNotMatch(check, /curl[^\n]*\|/, 'no download piped straight into a program');
  const verify = check.indexOf('sha256sum -c');
  assert.ok(verify > 0 && verify < check.indexOf('gunzip'), 'checksum before unpacking');
});

test('the docs build installs pinned versions', () => {
  const reqs = readFileSync(join(import.meta.dirname, '..', 'docs', 'requirements.txt'), 'utf8');
  const pkgs = reqs.split('\n').filter((l) => /^[a-z]/i.test(l));
  assert.ok(pkgs.length > 3);
  for (const p of pkgs) assert.match(p, /^[\w.-]+==[\w.]+/, p);
  for (const name of ['sphinx', 'myst-parser', 'furo']) {
    assert.ok(pkgs.some((p) => p.toLowerCase().startsWith(name + '==')), name);
  }
});
