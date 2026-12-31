// JSON between Trebol and JavaScript (a widget's element, a module imported by file): integers past 2^53 cross as
// BigInt and come back with every digit; everything else is as JSON.parse and JSON.stringify make it.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

test('a box of a BigInt throws the TypeError JSON.stringify throws for it: it is an object, not a BigInt', () => {
  for (const c of [Object(5n), [Object(9007199254740993n)], { n: Object(5n) }]) {
    assert.throws(() => JSON.stringify(c), TypeError);
    assert.throws(() => jsonOf(c), TypeError);
  }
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
  // a cycle still throws as JSON does
  const loop: unknown[] = [];
  loop.push(loop);
  assert.throws(() => jsonOf(loop), TypeError);
});

test('every getter of the data runs once, also when a key of it starts with the mark', () => {
  let n = 0;
  const x = { '\u0000trebol-key': true, get id(): number { return ++n; } };
  assert.equal(jsonOf(x), '{"\\u0000trebol-key":true,"id":1}');
  assert.equal(n, 1);
  let m = 0;
  assert.equal(jsonOf([1n, { get id(): number { return ++m; } }]), '[1,{"id":1}]');
  assert.equal(m, 1);
});

test('what a toJSON throws comes out of jsonOf, and the toJSON runs once', () => {
  for (const make of [() => new TypeError('bad'), () => new RangeError('bad'), () => 'thrown']) {
    let n = 0;
    const x = { toJSON(): string { n++; throw make(); } };
    assert.throws(() => jsonOf(x), (e: unknown) => String(e) === String(make()));
    assert.equal(n, 1);
  }
});

test("a box of a number or a text is written through its own conversion, as JSON.stringify writes it, run once", () => {
  let calls = 0;
  class Price extends Number {
    override valueOf(): number { calls++; return 42; }
  }
  class Text extends String {
    override toString(): string { calls++; return 'formatted'; }
  }
  class Marked extends String {
    override toString(): string { calls++; return '\u0000trebol-int:7'; }
  }
  class Prim extends Number {
    [Symbol.toPrimitive](): number { calls++; return 3; }
  }
  const plain = Object.assign(new Number(1), { valueOf: () => { calls++; return 9; } });
  for (const make of [() => new Price(1), () => new Text('raw'), () => new Marked('raw'), () => new Prim(1), () => plain]) {
    calls = 0;
    const want = JSON.stringify([make()]);
    const native = calls;
    calls = 0;
    assert.equal(jsonOf([make()]), want);
    assert.equal(calls, native, `${want}: runs as often as JSON.stringify runs it`);
    // beside a BigInt too, and the text comes back as written
    calls = 0;
    assert.deepEqual(jsOf(jsonOf([9007199254740993n, make()])!), [9007199254740993n, JSON.parse(want)[0]]);
    assert.equal(calls, native);
  }
});

test('a Proxy of the data meets the traps JSON.stringify sets off, no more, also beside a BigInt', () => {
  const traced = (log: string[]): unknown => {
    const h = (name: string): ProxyHandler<object> => ({
      get: (t, k, r) => (log.push(`${name} get ${String(k)}`), Reflect.get(t, k, r)),
      has: (t, k) => (log.push(`${name} has ${String(k)}`), Reflect.has(t, k)),
      ownKeys: (t) => (log.push(`${name} ownKeys`), Reflect.ownKeys(t)),
      getOwnPropertyDescriptor: (t, k) => (log.push(`${name} gopd ${String(k)}`), Reflect.getOwnPropertyDescriptor(t, k)),
      getPrototypeOf: (t) => (log.push(`${name} proto`), Reflect.getPrototypeOf(t)),
    });
    class Row {
      id = 1;
    }
    return [new Proxy({ id: 1 }, h('plain')), new Proxy({}, h('empty')), new Proxy(new Row(), h('row')),
      new Proxy([1, 2], h('array')), new Proxy(new String('s'), h('box')), 5];
  };
  for (const big of [false, true]) {
    const a: string[] = [];
    const b: string[] = [];
    const want = JSON.stringify(traced(a));
    const data = traced(b) as unknown[];
    if (big) data.push(9007199254740993n);
    const got = jsonOf(data);
    assert.equal(got, big ? want.slice(0, -1) + ',9007199254740993]' : want);
    assert.deepEqual(b, a);
  }
  // keys a Proxy gives only the first time: JSON.stringify takes the one time
  let calls = 0;
  const once = new Proxy({ id: 1 }, { ownKeys: (t) => (++calls === 1 ? Reflect.ownKeys(t) : []) });
  assert.equal(jsonOf([once, 1n]), '[{"id":1},1]');
  assert.equal(calls, 1);
});

test('jsonOf leaves the globals of JavaScript alone: it works with Error and BigInt frozen', () => {
  const code = `
    Object.freeze(Error); Object.freeze(BigInt.prototype); Object.freeze(Object.prototype);
    const { jsonOf } = await import(${JSON.stringify(new URL('../src/host/js-json.ts', import.meta.url).href)});
    class Row { constructor(i) { this.id = i; } }
    process.stdout.write(jsonOf([{}, new Row(1), new String('s'), 9007199254740993n]));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(out, '[{},{"id":1},"s",9007199254740993]');
});

test('jsonOf costs about what JSON.stringify with a replacer costs, for objects, instances, empty objects and boxes', () => {
  class Row {
    id: number;
    constructor(id: number) {
      this.id = id;
    }
  }
  const sets: Record<string, unknown[]> = {
    objects: Array.from({ length: 10000 }, (_, i) => ({ id: i })),
    instances: Array.from({ length: 10000 }, (_, i) => new Row(i)),
    empty: Array.from({ length: 10000 }, () => ({})),
    boxes: Array.from({ length: 10000 }, (_, i) => (i % 2 ? new String('s') : new Number(i))),
  };
  const median = (f: () => unknown): number => {
    const ts: number[] = [];
    for (let i = 0; i < 11; i++) {
      const t = performance.now();
      f();
      ts.push(performance.now() - t);
    }
    return ts.sort((p, q) => p - q)[5]!;
  };
  for (const [name, xs] of Object.entries(sets)) {
    const native = median(() => JSON.stringify(xs, (_k, v: unknown) => v));
    const ours = median(() => jsonOf(xs));
    // the old way threw for every instance and empty object: 17 to 38 times the cost
    assert.ok(ours < native * 3 + 1, `${name}: ${ours.toFixed(2)} ms against ${native.toFixed(2)} ms`);
  }
});

/** A little pseudo-random generator, so a failing case can be found again by its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A random value of JavaScript data, the same for the same seed, with getters, toJSON, boxes with conversions of
 * their own and texts that start with the mark; every piece of code in it counts its runs in `log`.
 */
function sample(seed: number, log: { n: number }, bigs: boolean): unknown {
  const r = rng(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  const texts = ['', 'a', '\u0000trebol-', '\u0000trebol-int:12', '\u0000trebol-str:x', 'x\u0000trebol-int:1', 'ñ😀', '"\\'];
  const J = JSON as unknown as { rawJSON?: (s: string) => unknown };
  const leaf = (): unknown => {
    switch (Math.floor(r() * (bigs ? 14 : 12))) {
      case 0: return null;
      case 1: return r() < 0.5;
      case 2: return Math.floor(r() * 2000) - 1000;
      case 3: return pick([0.5, -0, NaN, Infinity, 1e21]);
      case 4: return pick(texts);
      case 5: return undefined;
      case 6: return () => 1;
      case 7: { const t = pick(texts); return { toJSON: (k: string) => { log.n++; return [k, t]; } }; }
      case 8: { const t = pick(texts); return Object.assign(new String('s'), { toString: () => { log.n++; return t; } }); }
      case 9: return Object.assign(new Number(1), { valueOf: () => { log.n++; return 7; } });
      case 10: return J.rawJSON ? J.rawJSON(JSON.stringify(pick(texts))) : 'raw';
      case 11: return new Boolean(r() < 0.5);
      case 12: return BigInt(Math.floor(r() * 1e6)) * 10000000000000n;
      default: return -BigInt(Math.floor(r() * 100));
    }
  };
  const value = (depth: number): unknown => {
    if (depth > 3 || r() < 0.35) return leaf();
    const n = Math.floor(r() * 4);
    if (r() < 0.4) return Array.from({ length: n }, () => value(depth + 1));
    const o: Record<string, unknown> = {};
    for (let i = 0; i < n; i++) {
      const k = pick(texts) + i;
      if (r() < 0.25) {
        const v = value(depth + 1);
        Object.defineProperty(o, k, { enumerable: true, get: () => { log.n++; return v; } });
      } else o[k] = value(depth + 1);
    }
    return o;
  };
  return value(0);
}

test('random data with no BigInt: jsonOf writes what JSON.stringify writes, running its code as often', () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const a = { n: 0 };
    const b = { n: 0 };
    const want = JSON.stringify(sample(seed, a, false));
    assert.equal(jsonOf(sample(seed, b, false)), want, `seed ${seed}`);
    assert.equal(b.n, a.n, `seed ${seed}: code of the data ran as often`);
  }
});

test('random data with BigInts: what JSON.stringify writes with each BigInt as its digits, and back again', () => {
  const J = JSON as unknown as { rawJSON?: (s: string) => unknown };
  if (!J.rawJSON) return;
  for (let seed = 1; seed <= 3000; seed++) {
    const a = { n: 0 };
    const b = { n: 0 };
    const want = JSON.stringify(sample(seed, a, true), (_k, v: unknown) => (typeof v === 'bigint' ? J.rawJSON!(v.toString()) : v));
    const got = jsonOf(sample(seed, b, true));
    assert.equal(got, want, `seed ${seed}`);
    assert.equal(b.n, a.n, `seed ${seed}: code of the data ran as often`);
    if (got !== undefined) assert.deepEqual(jsOf(got), jsOf(want!), `seed ${seed}`);
  }
});
