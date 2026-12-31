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

test('with no BigInt, jsonOf writes what JSON.stringify writes, also for boxed texts, toJSON and raw JSON', () => {
  const marks = ['\u0000trebol-int:12', '\u0000trebol-str:x', '\u0000trebol-', 'plain'];
  const J = JSON as unknown as { rawJSON?: (s: string) => unknown };
  for (const t of marks) {
    const cases: unknown[] = [
      new String(t), [new String(t)], { k: new String(t) }, { toJSON: () => t }, [{ toJSON: () => new String(t) }],
      { [t]: new String(t) }, new Number(5), [new Boolean(false)], { d: new Date(0) },
      // a plain object that only says it is a String is still an object
      { [Symbol.toStringTag]: 'String', a: 1 },
    ];
    if (J.rawJSON) cases.push([J.rawJSON(JSON.stringify(t)), J.rawJSON('12')]);
    for (const c of cases) assert.equal(jsonOf(c), JSON.stringify(c), `${JSON.stringify(t)}: ${String(JSON.stringify(c))}`);
    // beside a BigInt, the boxed text still stays the text it is
    assert.deepEqual(jsOf(jsonOf([9007199254740993n, new String(t)])!), [9007199254740993n, t]);
  }
});

test('a boxed BigInt is written as its digits, as a BigInt is', () => {
  assert.equal(jsonOf([Object(9007199254740993n), { n: Object(5n) }]), '[9007199254740993,{"n":5}]');
});

test('a box whose tag hides it is still a box: a subclass, a prototype set again, or a tag of its own', () => {
  class Label extends String {
    get [Symbol.toStringTag](): string { return 'Label'; }
  }
  class Count extends Number {
    get [Symbol.toStringTag](): string { return 'Count'; }
  }
  const reset = (b: object): object => {
    Object.setPrototypeOf(b, Object.prototype);
    Object.defineProperty(b, Symbol.toStringTag, { value: 'Object' });
    return b;
  };
  for (const t of ['\u0000trebol-int:12', '\u0000trebol-str:x', '\u0000trebol-', 'plain']) {
    const boxes: unknown[] = [new Label(t), { k: new Label(t) }, reset(new String(t)), [reset(new String(t))], new Count(7)];
    for (const c of boxes) {
      assert.equal(jsonOf(c), JSON.stringify(c), `${JSON.stringify(t)}: ${String(JSON.stringify(c))}`);
      // beside a BigInt, the text stays the text it is
      assert.deepEqual(jsOf(jsonOf([9007199254740993n, c])!), [9007199254740993n, JSON.parse(JSON.stringify(c))]);
    }
  }
  class Big extends Object {
    get [Symbol.toStringTag](): string { return 'Big'; }
  }
  const big = Object(9007199254740993n) as object;
  Object.setPrototypeOf(big, Big.prototype);
  assert.equal(jsonOf([big, { n: reset(Object(5n) as object) }]), '[9007199254740993,{"n":5}]');
  // a cycle still throws as JSON does
  const loop: unknown[] = [];
  loop.push(loop);
  assert.throws(() => jsonOf(loop), TypeError);
});
