// The tools that build the website and the runtime empty their output folder first; a folder given by
// mistake (the disk, the home folder, the repository or one above it) is refused before anything goes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { refusal, replaceDir } from '../tools/replace-dir.ts';

const REPO = resolve(import.meta.dirname, '..');

test('a folder that holds the disk root, the home folder, the current folder or the repository is refused', () => {
  for (const out of ['/', homedir(), process.cwd(), REPO, join(REPO, '..'), join(REPO, 'src', '..')]) {
    assert.match(refusal(out) ?? '', /will not empty/, out);
  }
  for (const out of [join(REPO, '_site'), join(REPO, '..', 'elsewhere'), join(tmpdir(), 'x')]) {
    assert.equal(refusal(out), null, out);
  }
});

test('an output folder of its own is emptied', () => {
  const out = join(mkdtempSync(join(tmpdir(), 'trebol-out-')), 'site');
  mkdirSync(join(out, 'old'), { recursive: true });
  writeFileSync(join(out, 'old', 'x.txt'), 'x');
  replaceDir(out);
  assert.equal(existsSync(out), false);
  replaceDir(join(out, 'never-there'));
});
