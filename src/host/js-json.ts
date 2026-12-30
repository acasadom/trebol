// JSON between Trebol and JavaScript: a widget's element, a module imported by file. Trebol's integers are 64-bit,
// while a JavaScript number holds an integer exactly only up to 2^53: those past it cross as BigInt both ways, so
// an id of a database is the same id on the way back, not a rounded one that may be another's.

/** What a BigInt is written as on its way through JSON. A text of the data spelled just so would be taken for one. */
const BIG = '\u0000trebol-int:';

/** Numbers and texts of JSON, the texts first so a number inside one is left alone. */
const TOKENS = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** JSON text as a JavaScript value, integers past 2^53 as BigInt. */
export function jsOf(json: string): unknown {
  // 2^53 has 16 digits: with no run of 16, no integer is past it
  if (!/\d{16}/.test(json)) return JSON.parse(json);
  let any = false;
  const marked = json.replace(TOKENS, t => {
    if (t.startsWith('"') || !/^-?\d+$/.test(t) || Number.isSafeInteger(Number(t))) return t;
    any = true;
    return `"\\u0000trebol-int:${t}"`;
  });
  if (!any) return JSON.parse(json);
  return JSON.parse(marked, (_k, v: unknown) => typeof v === 'string' && v.startsWith(BIG) ? BigInt(v.slice(BIG.length)) : v);
}

/** A JavaScript value as JSON text, a BigInt as its digits; undefined for what JSON cannot write. Throws on a cycle. */
export function jsonOf(x: unknown): string | undefined {
  let big = false;
  const json = JSON.stringify(x, (_k, v: unknown) => {
    if (typeof v !== 'bigint') return v;
    big = true;
    return BIG + v.toString();
  }) as string | undefined;
  return big && json !== undefined ? json.replace(/"\\u0000trebol-int:(-?\d+)"/g, '$1') : json;
}
