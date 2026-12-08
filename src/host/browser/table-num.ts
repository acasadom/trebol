// --- the header of a column of numbers -----------------------------------------------

import { K, isSeries, type Cell, type Series } from '../../core/index.ts';
import { rowField, groupRow } from '../rows.ts';
import { NUMERIC, type Column } from './tables.ts';

/** What a table's headers were worked out from: its columns, and each row with its version. */
interface Worked { syms: unknown[]; stamp: unknown[]; flags: boolean[] }
const worked = new WeakMap<HTMLTableElement, Worked>();

const verOf = (c: Cell): number => (isSeries(c.t) || c.t === K.Map ? ((c as { s: Series<unknown> }).s.ver ?? 0) : 0);

/** Each row with its version, which maps and blocks change with any field; null when a row is an object, which has none. */
function stampOf(items: { row: Cell }[]): unknown[] | null {
  const out: unknown[] = [];
  for (const { row } of items) {
    if (row.t === K.Object) return null;
    out.push(row, verOf(row));
  }
  return out;
}

const sameStamp = (items: { row: Cell }[], stamp: unknown[]): boolean => {
  if (stamp.length !== items.length * 2) return false;
  for (let j = 0; j < items.length; j++) {
    const row = items[j]!.row;
    if (stamp[2 * j] !== row || stamp[2 * j + 1] !== verOf(row)) return false;
  }
  return true;
};

/**
 * A header sits on the right, as its numbers do, when every value of its column that is not none is a
 * number, money or a percent (and there is at least one). Read from every row, drawn or not, so a long table
 * does not move its headers as it scrolls. The rows are read again only when one changed (or is an object,
 * which shows no change): a sync that repaints the same rows costs one pass over them, not one per column.
 */
export function numericHeads(table: HTMLTableElement, cols: Column[], items: { row: Cell }[]): void {
  const ths = table.tHead!.rows[0]!.cells;
  const syms = cols.map(c => (c.image ? null : c.sym));
  const prev = worked.get(table);
  let flags: boolean[];
  if (prev !== undefined && prev.syms.length === syms.length && prev.syms.every((x, i) => x === syms[i]) && sameStamp(items, prev.stamp)) {
    flags = prev.flags;
  } else {
    flags = cols.map(c => numericColumn(c, items));
    const stamp = stampOf(items);
    if (stamp === null) worked.delete(table);
    else worked.set(table, { syms, stamp, flags });
  }
  cols.forEach((_, i) => ths[i]?.classList.toggle('tb-num', flags[i]!));
}

function numericColumn(c: Column, items: { row: Cell }[]): boolean {
  let some = false;
  if (c.image) return false;
  for (const { row } of items) {
    if (groupRow(row) !== null) continue;
    const v = rowField(row, c.sym);
    if (v.t === K.None) continue;
    if (NUMERIC.has(v.t)) some = true;
    else return false;
  }
  return some;
}
