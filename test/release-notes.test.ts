import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGE, releaseBody, section } from '../tools/release-notes.ts';

const ROOT = join(import.meta.dirname, '..');
const page = readFileSync(join(ROOT, PAGE), 'utf8');
const versionOf = (line: string): number[] => line.slice(3).split('.').map(Number);

test('the notes page has a section for the version in package.json', () => {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const body = section(page, version);
  assert.ok(body !== null && body.length > 0, `no notes for ${version} in ${PAGE}`);
});

test('every released version has a date, newest first', () => {
  const heads = page.split('\n').map((l, i) => [l, i] as const).filter(([l]) => /^## \d+\.\d+\.\d+$/.test(l));
  assert.ok(heads.length >= 17);
  const lines = page.split('\n');
  for (const [line, i] of heads) assert.match(lines[i + 2]!, /^Released \d{4}-\d{2}-\d{2}\.$/, line);
  for (let i = 1; i < heads.length; i++) {
    const [a, b] = [versionOf(heads[i - 1]![0]), versionOf(heads[i]![0])];
    const cmp = a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
    assert.ok(cmp > 0, `${heads[i - 1]![0]} should come before ${heads[i]![0]}`);
  }
});

test('a release body has its title, no date, and every heading one level up', () => {
  const sample = [
    '# Release notes', '', '## 1.10.0', '', 'Released 2027-01-02.', '', 'Intro.', '', '### New', '', '- a thing', '',
    '```md', '### kept as it is', '## not a version', '```', '', '## 1.1.0', '', 'Released 2027-01-01.', '', 'Old.', '',
  ].join('\n');
  assert.equal(releaseBody(sample, '1.10.0'),
    ['# Trebol 1.10.0', '', 'Intro.', '', '## New', '', '- a thing', '', '```md', '### kept as it is', '## not a version', '```', ''].join('\n'));
  assert.equal(releaseBody(sample, '1.1.0'), '# Trebol 1.1.0\n\nOld.\n');
  assert.equal(releaseBody(sample, '1.1'), null);
  assert.equal(releaseBody(sample, '1.10'), null);
});

test('the tool prints the notes and refuses a version with none', () => {
  const run = (...args: string[]) => execFileSync(process.execPath, ['tools/release-notes.ts', ...args], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });
  assert.match(run('0.3.1'), /^# Trebol 0\.3\.1\n\n- The page `trebol dev` serves/);
  assert.throws(() => run('--check', '99.0.0'), /has no notes for 99\.0\.0/);
});
