// The tools that build the website and the runtime empty their output folder first; a folder given by
// mistake (the disk, the home folder, the repository or one above it) is refused before anything goes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MARK, refusal, replaceDir } from '../tools/replace-dir.ts';

const REPO = resolve(import.meta.dirname, '..');

test('a folder that holds the disk root, the home folder, the current folder or the repository is refused', () => {
  for (const out of ['/', homedir(), process.cwd(), REPO, join(REPO, '..'), join(REPO, 'src', '..')]) {
    assert.match(refusal(out) ?? '', /will not empty/, out);
  }
  for (const out of [join(REPO, '_site'), join(REPO, '..', 'elsewhere'), join(tmpdir(), 'x')]) {
    assert.equal(refusal(out), null, out);
  }
});

test('the same folders reached through a symbolic link on the way are refused too', () => {
  // every link below lives in a fresh temporary folder; only refusal() runs, nothing is removed
  const tmp = mkdtempSync(join(tmpdir(), 'trebol-link-'));
  const links: [string, string][] = [['to-parent', join(REPO, '..')], ['to-repo', REPO], ['to-cwd', process.cwd()],
    ['to-home', homedir()], ['to-root', '/']];
  for (const [name, target] of links) symlinkSync(target, join(tmp, name));
  const repoName = REPO.split('/').pop()!;
  for (const out of [join(tmp, 'to-parent', repoName), join(tmp, 'to-repo'), join(tmp, 'to-repo', 'src', '..'),
    join(tmp, 'to-cwd'), join(tmp, 'to-home'), join(tmp, 'to-root')]) {
    assert.match(refusal(out) ?? '', /will not empty/, out);
  }
  // a folder that is not there yet under a link is judged by where the link goes
  assert.equal(refusal(join(tmp, 'to-repo', '_site-not-there', 'deeper')), null);
});

test('a folder with files no Trebol tool made is refused, an empty or marked one is not', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'trebol-own-'));
  const foreign = join(tmp, 'photos');
  mkdirSync(foreign);
  writeFileSync(join(foreign, 'a.jpg'), 'x');
  assert.match(refusal(foreign) ?? '', /not made by a Trebol tool/);
  const empty = join(tmp, 'empty');
  mkdirSync(empty);
  assert.equal(refusal(empty), null);
  const built = join(tmp, 'built');
  mkdirSync(built);
  writeFileSync(join(built, 'index.html'), '<meta name="generator" content="trebol build">');
  assert.equal(refusal(built), null);
});

test('an output folder of its own is emptied, keeps its mark and can be emptied again', () => {
  const out = join(mkdtempSync(join(tmpdir(), 'trebol-out-')), 'site');
  replaceDir(out);
  assert.deepEqual(readdirSync(out), [MARK]);
  mkdirSync(join(out, 'old'), { recursive: true });
  writeFileSync(join(out, 'old', 'x.txt'), 'x');
  replaceDir(out);
  assert.deepEqual(readdirSync(out), [MARK]);
  replaceDir(join(out, 'never-there'));
  assert.equal(existsSync(join(out, 'never-there', MARK)), true);
});
