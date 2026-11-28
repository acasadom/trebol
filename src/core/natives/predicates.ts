// Type predicates: integer? string? series? ... one native per datatype and
// built-in typeset. They are called on nearly every step of the UI dialect,
// so they check the value's kind against a table instead of running a body.

import { KIND_NAMES, TYPESETS, kindBit, kindTable, type Kind } from '../kinds.ts';
import { TRUE, FALSE } from '../values.ts';
import { native, value } from './define.ts';

function predicate(type: string, bits: bigint): void {
  const has = kindTable(bits);
  native(`${type.slice(0, -1)}?`, `["True if the value is ${type}" value [any-type!]]`, (_t, f) =>
    value(has[f.args[0]!.t] ? TRUE : FALSE));
}

KIND_NAMES.forEach((type, k) => predicate(type, kindBit(k as Kind)));
for (const [type, bits] of Object.entries(TYPESETS)) predicate(type, bits);
