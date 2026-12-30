// JSON between Trebol and JavaScript: a widget's element, a module imported by file. Trebol's integers are 64-bit,
// while a JavaScript number holds an integer exactly only up to 2^53: those past it cross as BigInt both ways, so
// an id of a database is the same id on the way back, not a rounded one that may be another's.

/** What a BigInt is written as on its way through JSON. */
const BIG = '\u0000trebol-int:';
/**
 * What a text of the data that starts with MARK is written as on the same way, so no text is ever taken for a
 * BigInt: it gets STR in front, which comes off again.
 */
const MARK = '\u0000trebol-';
const STR = '\u0000trebol-str:';

/** Numbers and texts of JSON, the texts first so a number inside one is left alone; a key is a text with a colon after. */
const TOKENS = /"(?:[^"\\]|\\.)*"(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** A JSON text token's value, when it is a value (not a key) and starts with MARK. */
function marked(t: string, key: string | undefined): string | null {
  if (key !== undefined || !t.startsWith('"\\u0000')) return null;
  const s = JSON.parse(t) as string;
  return s.startsWith(MARK) ? s : null;
}

/** JSON text as a JavaScript value, integers past 2^53 as BigInt. */
export function jsOf(json: string): unknown {
  // 2^53 has 16 digits: with no run of 16, no integer is past it
  if (!/\d{16}/.test(json)) return JSON.parse(json);
  let any = false;
  const out = json.replace(TOKENS, (t: string, key: string | undefined) => {
    if (t.startsWith('"')) {
      const s = marked(t, key);
      return s === null ? t : JSON.stringify(STR + s);
    }
    if (!/^-?\d+$/.test(t) || Number.isSafeInteger(Number(t))) return t;
    any = true;
    return JSON.stringify(BIG + t);
  });
  if (!any) return JSON.parse(json);
  return JSON.parse(out, (_k, v: unknown) => {
    if (typeof v !== 'string') return v;
    if (v.startsWith(BIG)) return BigInt(v.slice(BIG.length));
    return v.startsWith(STR) ? v.slice(STR.length) : v;
  });
}

/** Whether `f`, a valueOf of a boxed kind, takes `v`: only a value of that kind has what it reads. */
function boxedBy(f: () => unknown, v: object): boolean {
  try {
    f.call(v);
    return true;
  } catch {
    return false;
  }
}

/**
 * A value as JSON.stringify writes it, past the replacer: a boxed text, number, boolean or BigInt as the primitive
 * it holds, and raw JSON of a text as that text. The replacer sees the value before JSON takes it out of its box,
 * so without this a boxed text would cross unescaped and a boxed BigInt would fail.
 */
function asWritten(v: unknown): unknown {
  if (typeof v !== 'object' || v === null) return v;
  const raw = JSON as unknown as { isRawJSON?: (x: unknown) => boolean };
  if (raw.isRawJSON?.(v)) {
    const r = JSON.parse((v as { rawJSON: string }).rawJSON) as unknown;
    return typeof r === 'string' ? r : v;
  }
  // the tag first, which a plain object or array answers at once; a tag can be claimed, so the box is checked
  switch (Object.prototype.toString.call(v)) {
    case '[object String]': return boxedBy(String.prototype.valueOf, v) ? String(v) : v;
    case '[object Number]': return boxedBy(Number.prototype.valueOf, v) ? Number(v) : v;
    case '[object Boolean]': return boxedBy(Boolean.prototype.valueOf, v) ? Boolean.prototype.valueOf.call(v) : v;
    case '[object BigInt]': return boxedBy(BigInt.prototype.valueOf, v) ? BigInt.prototype.valueOf.call(v) : v;
    default: return v;
  }
}

/** A JavaScript value as JSON text, a BigInt as its digits; undefined for what JSON cannot write. Throws on a cycle. */
export function jsonOf(x: unknown): string | undefined {
  let big = false;
  const json = JSON.stringify(x, (_k, w: unknown) => {
    const v = asWritten(w);
    if (typeof v === 'bigint') {
      big = true;
      return BIG + v.toString();
    }
    return typeof v === 'string' && v.startsWith(MARK) ? STR + v : v;
  }) as string | undefined;
  if (json === undefined || !json.includes('"\\u0000trebol-')) return json;
  // a whole-token walk: a text that holds the mark in its middle is one token, never cut
  return json.replace(TOKENS, (t: string, key: string | undefined) => {
    if (!t.startsWith('"')) return t;
    const s = marked(t, key);
    if (s === null) return t;
    if (s.startsWith(BIG)) return big ? s.slice(BIG.length) : t;
    return s.startsWith(STR) ? JSON.stringify(s.slice(STR.length)) : t;
  });
}
