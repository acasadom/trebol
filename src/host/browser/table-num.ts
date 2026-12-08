// --- the header of a column of numbers -----------------------------------------------

import { K, type Cell } from '../../core/index.ts';
import { rowField, groupRow } from '../rows.ts';
import { NUMERIC, type Column } from './tables.ts';

/**
 * A header sits on the right, as its numbers do, when every value of its column that is not none is a
 * number, money or a percent (and there is at least one). Read from every row, drawn or not, so a long table
 * does not move its headers as it scrolls.
 */
export function numericHeads(table: HTMLTableElement, cols: Column[], items: { row: Cell }[]): void {
  const ths = table.tHead!.rows[0]!.cells;
  cols.forEach((c, i) => {
    const th = ths[i];
    if (th === undefined) return;
    let some = false;
    let all = !c.image;
    for (let j = 0; all && j < items.length; j++) {
      const row = items[j]!.row;
      if (groupRow(row) !== null) continue;
      const v = rowField(row, c.sym);
      if (v.t === K.None) continue;
      if (NUMERIC.has(v.t)) some = true;
      else all = false;
    }
    th.classList.toggle('tb-num', all && some);
  });
}
