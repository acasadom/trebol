// The headers of a table of objects are worked out again only when a row changed: the second pass over the
// same rows reads none of their cells, and a write to a field (through ctxSet) makes the next one read them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { K, intern, ctxSet, ctxFind, type Cell, type Ctx } from '../src/core/index.ts';
import { numericHeads } from '../src/host/browser/table-num.ts';

function rowsOf(n: number, reads: { n: number }): { rows: { row: Cell }[]; ctxs: Ctx[] } {
  const keys = ['a', 'b', 'c'].map(intern);
  const ctxs: Ctx[] = [];
  const rows = Array.from({ length: n }, (_, i) => {
    const vals = new Proxy([{ t: K.Integer, v: i }, { t: K.Integer, v: 1 }, { t: K.Integer, v: 2 }] as Cell[], {
      get(t, k, r) { if (typeof k === 'string' && /^\d+$/.test(k)) reads.n++; return Reflect.get(t, k, r); },
    });
    const ctx: Ctx = { keys, vals, parent: null };
    ctxs.push(ctx);
    return { row: { t: K.Object, ctx } as unknown as Cell };
  });
  return { rows, ctxs };
}

const fakeTable = (cols: number): { table: HTMLTableElement; flags: boolean[] } => {
  const flags: boolean[] = Array(cols).fill(false);
  const cells = flags.map((_, i) => ({ classList: { toggle: (_c: string, on: boolean) => { flags[i] = on; } } }));
  return { table: { tHead: { rows: [{ cells }] } } as unknown as HTMLTableElement, flags };
};

test('headers of a table of objects are not worked out again while its rows did not change', () => {
  const reads = { n: 0 };
  const { rows, ctxs } = rowsOf(1000, reads);
  const cols = ['a', 'b', 'c'].map(n => ({ sym: intern(n) })) as never[];
  const { table, flags } = fakeTable(3);
  numericHeads(table, cols, rows);
  assert.deepEqual(flags, [true, true, true]);
  const first = reads.n;
  assert.ok(first >= 3000, `${first} reads the first time`);
  reads.n = 0;
  numericHeads(table, cols, rows);
  assert.equal(reads.n, 0);
  // a field written to text: the next pass reads again and the header of its column changes
  ctxSet(ctxs[7]!, ctxFind(ctxs[7]!, intern('b')), { t: K.String, s: { data: [104] } } as unknown as Cell);
  reads.n = 0;
  numericHeads(table, cols, rows);
  assert.ok(reads.n > 0);
  assert.deepEqual(flags, [true, false, true]);
  // and the result is kept again
  reads.n = 0;
  numericHeads(table, cols, rows);
  assert.equal(reads.n, 0);
});

test('a column whose every value is none is not numeric, and one with a number among nones is', () => {
  const keys = ['a', 'b'].map(intern);
  const row = (a: Cell, b: Cell) => ({ row: { t: K.Object, ctx: { keys, vals: [a, b], parent: null } } as unknown as Cell });
  const none = { t: K.None } as Cell;
  const rows = [row(none, none), row(none, { t: K.Integer, v: 3 } as Cell), row(none, none)];
  const cols = ['a', 'b'].map(n => ({ sym: intern(n) })) as never[];
  const { table, flags } = fakeTable(2);
  numericHeads(table, cols, rows);
  assert.deepEqual(flags, [false, true]);
});
