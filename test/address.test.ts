// The address the browser is given for a file, a url or a string.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, NONE } from '../src/core/index.ts';
import { address } from '../src/host/address.ts';

const one = (src: string) => address(load(src).s.data[0]!);

test('a file names a file: a hash, a question mark, a space or a percent in it is part of the name', () => {
  assert.equal(one('%pics/a.png'), 'pics/a.png');
  assert.equal(one('%"pics/a#1.png"'), 'pics/a%231.png');
  assert.equal(one('%"a?b.png"'), 'a%3Fb.png');
  assert.equal(one('%"my pics/a b.png"'), 'my%20pics/a%20b.png');
  assert.equal(one('%a%2541.png'), 'a%2541.png');
  assert.equal(one('%/root/x.png'), '/root/x.png');
  assert.equal(one('%../up/x.png'), '../up/x.png');
});

test('a url and a string are addresses as written; none is no address', () => {
  assert.equal(one('http://example.com/a.png?size=2#top'), 'http://example.com/a.png?size=2#top');
  assert.equal(one('"pics/a.png#x"'), 'pics/a.png#x');
  assert.equal(address(NONE), null);
});
