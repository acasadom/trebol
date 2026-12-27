// The script tag that loads Trebol from a CDN pins a version and its integrity (tools/sri.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGES, integrity, pin, tagFor, tagsIn } from '../tools/sri.ts';
import { runtimeJs } from '../tools/build.ts';

const ROOT = join(import.meta.dirname, '..');
const OLD = '<script type="module" src="https://cdn.jsdelivr.net/npm/trebol@0.11/dist/trebol.js"></script>';

test('pin puts the exact version and the hash in every tag, and does it once', () => {
  const page = `a\n${OLD}\nb\n${OLD}\n`;
  const once = pin(page, '0.13.0', 'sha384-x');
  assert.equal(once, `a\n${tagFor('0.13.0', 'sha384-x')}\nb\n${tagFor('0.13.0', 'sha384-x')}\n`);
  assert.equal(pin(once, '0.13.0', 'sha384-x'), once);
  assert.equal(pin(once, '0.14.0', 'sha384-y'), pin(page, '0.14.0', 'sha384-y'));
  assert.equal(tagsIn(once), 2);
});

test('pin puts the same version in the CDN address of an add-on package, which has no integrity to give', () => {
  const page = 'import https://cdn.jsdelivr.net/npm/trebol-paint@0.11/dist/paint.js\n';
  const once = pin(page, '0.14.0', 'sha384-x');
  assert.equal(once, 'import https://cdn.jsdelivr.net/npm/trebol-paint@0.14.0/dist/paint.js\n');
  assert.equal(pin(once, '0.14.0', 'sha384-x'), once);
});

test('integrity is the sha384 of the file in base64', () => {
  assert.equal(integrity(''), 'sha384-OLBgp1GsljhM2TJ+sbHjaiH9txEUvgdDTAzHv2P24donTt6/529l+9Ua0vFImLlb');
});

test('the pages that load Trebol from the CDN each hold one tag, with a version and a hash', () => {
  for (const name of PAGES) {
    const page = readFileSync(join(ROOT, name), 'utf8');
    assert.equal(tagsIn(page), 1, name);
    assert.match(page, /trebol@\d+\.\d+\.\d+\/dist\/trebol\.js" integrity="sha384-[A-Za-z0-9+/]{64}" crossorigin="anonymous"/, name);
  }
});

test('the build is the same every time, so its hash is known before the release', async () => {
  assert.equal(integrity(await runtimeJs()), integrity(await runtimeJs()));
});
