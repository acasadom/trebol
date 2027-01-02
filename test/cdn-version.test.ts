// Every page that loads Trebol from the CDN names the exact version in package.json (the integrity hash belongs
// to one version), so a release fails here until README and the docs point at it: npm run sri does it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

test('CDN links name the current version', () => {
  const version: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  const files = execFileSync('git', ['ls-files', '*.md', '*.html', '*.trb'], { cwd: ROOT, encoding: 'utf8' })
    // The release notes keep each version's own text, links to the version then current among them.
    .split('\n').filter(f => f !== '' && f !== 'docs/releases.md');
  const found: string[] = [];
  const wrong: string[] = [];
  for (const f of files) {
    for (const m of readFileSync(join(ROOT, f), 'utf8').matchAll(/npm\/(trebol(?:-[a-z0-9-]+)?)@([0-9][^/"'\s]*)/g)) {
      found.push(f);
      if (m[2] !== version) wrong.push(`${f}: ${m[1]}@${m[2]}`);
    }
  }
  assert.ok(found.includes('README.md'), 'README.md has a CDN link');
  assert.deepEqual(wrong, [], `CDN links should be trebol@${version}`);
});
