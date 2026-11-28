// first .. tenth, last and empty?: natives, since the UI dialect calls them on
// nearly every step and a mezzanine body is copied on each call. Same values
// and types as R3.

import { K } from '../kinds.ts';
import { pick, isMiss } from '../access.ts';
import { NONE, TRUE, FALSE, type Cell, type TupleCell } from '../values.ts';
import type { SeriesCell } from '../series.ts';
import { native, value, fail } from './define.ts';

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

ORDINALS.forEach((name, n) => {
  const index: Cell = { t: K.Integer, v: n + 1 };
  native(name, `["The ${name} value of a series." series]`, (_t, f) => {
    const r = pick(f.args[0]!, index);
    return isMiss(r) ? fail('script', r.miss, r.msg) : value(r);
  });
});

native('last', '["The last value of a series, or none at its tail." series [series! tuple!]]', (_t, f) => {
  const x = f.args[0]!;
  if (x.t === K.Tuple) {
    const v = (x as TupleCell).v;
    return value({ t: K.Integer, v: v[v.length - 1]! });
  }
  const s = x as SeriesCell;
  const n = s.s.data.length;
  if (s.i >= n) return value(NONE);
  const r = pick({ ...s, i: n - 1 } as Cell, { t: K.Integer, v: 1 });
  return isMiss(r) ? fail('script', r.miss, r.msg) : value(r);
});

native('empty?', '["True if the series has nothing from its position on, the map, object, bitset or typeset nothing at all, or it is none." series [series! map! object! bitset! typeset! none!]]', (_t, f) => {
  const x = f.args[0]!;
  switch (x.t) {
    case K.None: return value(TRUE);
    case K.Map: return value(x.s.data.length === 0 ? TRUE : FALSE);
    case K.Object: case K.Error: return value(x.ctx.keys.length === 0 ? TRUE : FALSE);
    case K.Bitset: return value(x.s.data.length === 0 ? TRUE : FALSE);
    case K.Typeset: return value(x.bits === 0n ? TRUE : FALSE);
    default: {
      const s = x as SeriesCell;
      return value(s.i >= s.s.data.length ? TRUE : FALSE);
    }
  }
});
