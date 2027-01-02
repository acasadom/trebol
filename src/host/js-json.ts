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

/**
 * A JavaScript value as JSON text, a BigInt as its digits; undefined for what JSON cannot write. Throws on a cycle,
 * on a box of a BigInt (as JSON.stringify does: it is an object, not a BigInt), and whatever a toJSON, a getter or a
 * conversion of the data throws.
 *
 * One JSON.stringify does all of it, so every getter, toJSON, conversion and trap of a Proxy of the data runs as
 * JSON.stringify runs it, and nothing else does. Its replacer turns a BigInt into a text that starts with a mark made
 * new for the call, from random bits: no text of the data can hold it, as nothing of the data sees it before the
 * text is written. Then each such text in the JSON becomes the digits it holds.
 */
export function jsonOf(x: unknown): string | undefined {
  let mark: string | undefined;
  const json = JSON.stringify(x, (_k, v: unknown) => {
    if (typeof v !== 'bigint') return v;
    mark ??= `${BIG}${Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join('.')}:`;
    return mark + v.toString();
  }) as string | undefined;
  if (mark === undefined || json === undefined) return json;
  // each piece after the first starts with the digits and the quote that ends the text
  const parts = json.split(JSON.stringify(mark).slice(0, -1));
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i]!;
    const end = p.indexOf('"');
    parts[i] = p.slice(0, end) + p.slice(end + 1);
  }
  return parts.join('');
}
