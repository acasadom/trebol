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

/** Whether `v` holds what `f`, a valueOf of a boxed kind, reads: only a box of that kind does, whatever its tag says. */
function holds(f: () => unknown, v: object): boolean {
  // the error thrown for any other object is dropped: no stack to take (most of what it costs, where engines take one)
  const E = Error as { stackTraceLimit?: number };
  const limit = E.stackTraceLimit;
  if (typeof limit === 'number') E.stackTraceLimit = 0;
  try {
    f.call(v);
    return true;
  } catch {
    return false;
  } finally {
    if (typeof limit === 'number') E.stackTraceLimit = limit;
  }
}

/**
 * Whether `v` may be a box of a text, number, boolean or BigInt, told without throwing for the objects data is made
 * of: an array never is, and a plain object is one only with a text's own length or no keys of its own (a box whose
 * prototype was set to a plain one). Anything else may be, and `unboxed` asks it.
 */
function mayBeBox(v: object): boolean {
  if (Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v) as unknown;
  if (p !== Object.prototype && p !== null) return true;
  if (Object.hasOwn(v, 'length')) return true;
  for (const _ in v) return false;
  return true;
}

/**
 * A box as JSON.stringify takes it out: a number or a text through its own conversion (valueOf, toString,
 * Symbol.toPrimitive), a boolean or a BigInt as what it holds. Anything else as it is.
 */
function unboxed(v: object): unknown {
  if (holds(Number.prototype.valueOf, v)) return +(v as unknown as number);
  if (holds(String.prototype.valueOf, v)) return `${v as unknown as string}`;
  if (holds(Boolean.prototype.valueOf, v)) return Boolean.prototype.valueOf.call(v);
  if (holds(BigInt.prototype.valueOf, v)) return BigInt.prototype.valueOf.call(v);
  return v;
}

/**
 * A JavaScript value as JSON text, a BigInt as its digits; undefined for what JSON cannot write. Throws on a cycle,
 * and whatever a toJSON, a getter or a conversion of the data throws.
 *
 * One JSON.stringify, so every getter, toJSON and conversion of the data runs once, as JSON.stringify runs it.
 * Its replacer sees each value after toJSON but before JSON takes a box apart, so it takes the boxes apart itself,
 * with the same conversions, and hands JSON the primitive. Then a BigInt becomes a mark, a text that starts with
 * the mark gets another in front, and a walk over the JSON turns the marks back: a BigInt into its digits, a text
 * into itself. The one box this misses is a BigInt's with its prototype set to a plain one and keys of its own:
 * JSON.stringify throws its TypeError for it, as it does for any BigInt.
 */
export function jsonOf(x: unknown): string | undefined {
  let big = false;
  const raw = JSON as unknown as { isRawJSON?: (x: unknown) => boolean };
  const json = JSON.stringify(x, (_k, w: unknown) => {
    let v = w;
    if (typeof v === 'object' && v !== null) {
      // raw JSON goes out as written: a text in it is still a text that may start with the mark
      if (raw.isRawJSON?.(v)) {
        const r = JSON.parse((v as { rawJSON: string }).rawJSON) as unknown;
        return typeof r === 'string' && r.startsWith(MARK) ? STR + r : v;
      }
      if (mayBeBox(v)) v = unboxed(v);
    }
    if (typeof v === 'bigint') {
      big = true;
      return BIG + v.toString();
    }
    if (typeof v === 'string' && v.startsWith(MARK)) return STR + v;
    return v;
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
