// JSON between Trebol and JavaScript (a widget's element, a module imported by file): integers past 2^53 cross as
// BigInt and come back with every digit; everything else is as JSON.parse and JSON.stringify make it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jsOf, jsonOf } from '../src/host/js-json.ts';

test('integers past 2^53 come as BigInt; those within, and decimals, as numbers', () => {
  assert.deepEqual(jsOf('[9007199254740993, -9223372036854775808, 9007199254740991, 1.5, 12345678901234567.5, 1e300]'),
    [9007199254740993n, -9223372036854775808n, 9007199254740991, 1.5, 12345678901234567.5, 1e300]);
  assert.deepEqual(jsOf('{"id": 9223372036854775807, "n": 3}'), { id: 9223372036854775807n, n: 3 });
});

test('digits inside a text stay a text', () => {
  assert.deepEqual(jsOf('["9007199254740993", "a \\" 9007199254740993", 9007199254740993]'),
    ['9007199254740993', 'a " 9007199254740993', 9007199254740993n]);
});

test('a BigInt is written as its digits, and what comes in goes out the same', () => {
  assert.equal(jsonOf({ id: 9007199254740993n, at: [1, 2.5], s: '9007199254740993' }), '{"id":9007199254740993,"at":[1,2.5],"s":"9007199254740993"}');
  for (const j of ['[9007199254740993,-9223372036854775808,1,"x"]', '{"a":{"b":[9223372036854775807]}}', '"plain"', '[]']) {
    assert.equal(jsonOf(jsOf(j)), j);
  }
  assert.equal(jsonOf(undefined), undefined);
});

test('a text spelled like the mark a BigInt crosses as stays that text, both ways', () => {
  const texts = ['\u0000trebol-int:12', '\u0000trebol-int:abc', '\u0000trebol-str:x', '\u0000trebol-', 'a\u0000trebol-int:1'];
  for (const t of texts) {
    // alone, beside a BigInt, nested, and as a key
    const x = [9007199254740993n, t, { [t]: t, deep: [t, 9223372036854775807n] }];
    const json = jsonOf(x)!;
    assert.deepEqual(JSON.parse(json.replace(/(-?\d{16,})/g, '"$1"')), ['9007199254740993', t, { [t]: t, deep: [t, '9223372036854775807'] }]);
    assert.deepEqual(jsOf(json), x);
    assert.deepEqual(jsOf(JSON.stringify([t, { [t]: 1 }])), [t, { [t]: 1 }]);
    assert.equal(jsonOf([t, { [t]: 1 }]), JSON.stringify([t, { [t]: 1 }]));
  }
});
