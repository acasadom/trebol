// What a user types into a field, read in the format of a language: numbers, amounts, dates and times, as
// Trebol reads them (`1234.5`, `2026-11-03`, `09:30`). Whatever a language writes reads back: its own digits
// (Arabic, Persian, Devanagari...), its minus sign, its separators and how it groups thousands, its marks of
// writing direction, and its words for morning and afternoon.

/** The marks that set the direction of writing, which Intl puts around numbers and dates in some languages. */
const DIRECTION = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Spaces a language may group thousands with, and a space typed for them. */
const SPACE = /[\s\u00a0\u202f]/;
/** Stands for a space or an apostrophe typed between digits in a language that groups with neither. */
const OTHER_GROUP = '\uE000';

interface Local {
  digits: Map<string, string>;
  minus: string;
  plus: string;
  decimal: string;
  group: string;
  /** How many digits the last group of thousands holds (3), and the groups before it (3; 2 in en-IN). */
  primary: number;
  secondary: number;
  /** The language's words for before and after noon, in lower case, the longest first. */
  periods: [string, 'am' | 'pm'][];
}

const LOCALS = new Map<string, Local>();

function numberParts(lang: string, opts: Intl.NumberFormatOptions, n: number): Intl.NumberFormatPart[] {
  try { return new Intl.NumberFormat(lang, opts).formatToParts(n); } catch { return []; /* unknown language tag */ }
}

function period(lang: string, hour: number): string | undefined {
  try {
    const parts = new Intl.DateTimeFormat(lang, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).formatToParts(Date.UTC(2026, 0, 1, hour));
    return parts.find(p => p.type === 'dayPeriod')?.value;
  } catch { return undefined; }
}

const words = (s: string): string => s.replace(DIRECTION, '').replace(/[\s\u00a0\u202f]+/g, ' ').trim().toLowerCase();

function local(lang: string): Local {
  const known = LOCALS.get(lang);
  if (known !== undefined) return known;
  const find = (parts: Intl.NumberFormatPart[], type: string): string | undefined =>
    parts.find(p => p.type === type)?.value.replace(DIRECTION, '') || undefined;
  const digits = new Map<string, string>();
  for (let d = 0; d <= 9; d++) {
    const shown = find(numberParts(lang, { useGrouping: false }, d), 'integer');
    if (shown !== undefined) digits.set(shown, String(d));
  }
  const sample = numberParts(lang, {}, 12345.6);
  const sizes = numberParts(lang, {}, 1234567890).filter(p => p.type === 'integer').map(p => p.value.length);
  const primary = sizes.length > 1 ? sizes[sizes.length - 1]! : 3;
  const periods: [string, 'am' | 'pm'][] = [];
  for (const [hour, half] of [[9, 'am'], [21, 'pm']] as const) {
    const w = period(lang, hour);
    if (w !== undefined && words(w) !== '') periods.push([words(w), half]);
  }
  periods.sort((a, b) => b[0].length - a[0].length);
  const l: Local = {
    digits,
    minus: find(numberParts(lang, {}, -1), 'minusSign') ?? '-',
    plus: find(numberParts(lang, { signDisplay: 'always' }, 1), 'plusSign') ?? '+',
    decimal: find(sample, 'decimal') ?? '.',
    group: find(sample, 'group') ?? ',',
    primary,
    secondary: sizes.length > 2 ? sizes[sizes.length - 2]! : primary,
    periods,
  };
  LOCALS.set(lang, l);
  return l;
}

/** The decimal and group separators of a language: `,` and `.` in `es`. */
export function separators(lang: string): { decimal: string; group: string } {
  const { decimal, group } = local(lang);
  return { decimal, group };
}

/** Text with the language's digits as 0-9, its signs as `-` and `+`, and no marks of direction. */
export function plain(s: string, lang: string): string {
  const l = local(lang);
  let t = s.replace(DIRECTION, '');
  for (const [sign, ascii] of [[l.minus, '-'], ['\u2212', '-'], [l.plus, '+']]) if (sign !== ascii) t = t.split(sign).join(ascii);
  return [...t].map(ch => l.digits.get(ch) ?? ch).join('');
}

/**
 * The whole part of a number without its thousands separators, or null when they are not where the
 * language puts them: `1,234,567` and `12,34,567` in `en-IN` read, `1,2,3` reads in no language.
 */
function ungrouped(whole: string, l: Local): string | null {
  const m = /^([+-]?)(.*)$/.exec(whole)!;
  const pieces = m[2]!.split(l.group);
  if (pieces.length === 1) return whole;
  if (!pieces.every(p => /^\d+$/.test(p))) return null;
  const last = pieces.length - 1;
  const fits = pieces.every((p, i) => (i === last ? p.length === l.primary : i === 0 ? p.length <= l.secondary : p.length === l.secondary));
  return fits ? m[1]! + pieces.join('') : null;
}

/**
 * An amount typed in a language as Trebol reads it (`1234.5`), or null when it is not one.
 * Currency signs and names are dropped. Thousands only count where the language groups them; a single
 * other separator is the decimal one, so `12.5` is twelve and a half in `es` too.
 */
export function readLocal(s: string, lang: string): string | null {
  const l = local(lang);
  const sep = (ch: string): boolean => ch === l.decimal || ch === l.group || ch === '.' || ch === ',';
  let t = plain(s, lang)
    // a currency name and the dots it is written with, as `EUR` or `ج.م.`
    .replace(/[.,]*\p{L}[\p{L}.,]*/gu, '')
    // a space typed between digits groups them when the language groups with a space; elsewhere it goes
    .replace(/(?<=\d)[\s\u00a0\u202f]+(?=\d)/g, SPACE.test(l.group) ? l.group : OTHER_GROUP)
    .replace(/(?<=\d)['\u2019](?=\d)/g, l.group === '\u2019' || l.group === "'" ? l.group : OTHER_GROUP);
  // and an apostrophe or a space where the language groups otherwise only where it would group
  let misplaced = false;
  t = t.replace(/\d+(?:\uE000\d+)+/g, run => ungrouped(run, { ...l, group: OTHER_GROUP }) ?? (misplaced = true, ''));
  if (misplaced) return null;
  t = [...t].filter(ch => /[0-9+-]/.test(ch) || sep(ch)).join('');
  if (t.includes(l.decimal)) {
    const [whole, ...rest] = t.split(l.decimal);
    if (rest.length > 1) return null;
    const w = ungrouped(whole!, l);
    if (w === null) return null;
    t = `${w}.${rest[0]}`;
  } else if (t.includes(l.group) && ungrouped(t, l) !== null) {
    t = ungrouped(t, l)!;
  } else if ([...t].filter(sep).length === 1) {
    t = t.replace(/[.,]/, '.');
  }
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? t : null;
}

/**
 * A number typed in a language as Trebol reads it (`0.04`), or null when it is not one.
 * Unlike an amount, only digits, signs, separators and spaces count (a currency sign or a
 * letter makes it no number), and an exponent (`1e5`, `1,5e3` in `es`) goes as typed.
 */
export function readNumber(s: string, lang: string): string | null {
  const l = local(lang);
  const t = plain(s, lang).trim();
  if (/^[+-]?(\d+\.?\d*|\.\d+)[eE][+-]?\d+$/.test(t)) return t;
  // with the language's own decimal separator before the exponent: 1,5e3 in es
  const withPoint = t.replace(l.decimal, '.');
  if (l.decimal !== '.' && withPoint !== t && /^[+-]?(\d+\.\d*|\.\d+)[eE][+-]?\d+$/.test(withPoint)) return withPoint;
  if (![...t].every(ch => /[0-9+\-.,'\u2019]/.test(ch) || SPACE.test(ch) || ch === l.decimal || ch === l.group)) return null;
  return readLocal(t, lang);
}

/** The order of day, month and year in the dates of a language: `dmy` in `es`, `mdy` in `en`. */
function dateOrder(lang: string): string {
  let parts: Intl.DateTimeFormatPart[] = [];
  try { parts = new Intl.DateTimeFormat(lang, { timeZone: 'UTC', calendar: 'gregory' }).formatToParts(Date.UTC(2026, 10, 23)); } catch { /* unknown language tag */ }
  const order = parts.map(p => p.type[0]).filter(c => c === 'd' || c === 'm' || c === 'y').join('');
  return order.length === 3 ? order : 'dmy';
}

/**
 * A date typed in a language as Trebol reads it (`2026-11-03`), or null when it is not one.
 * Day, month and year go in the order of the language with any separator; `2026-11-03`
 * reads in every language, and a two-digit year is in this century.
 */
export function readDate(s: string, lang: string): string | null {
  const nums = plain(s, lang).trim().split(/[^0-9]+/).filter(n => n !== '');
  if (nums.length !== 3) return null;
  const order = nums[0]!.length === 4 ? 'ymd' : dateOrder(lang);
  const at = (c: string): number => Number(nums[order.indexOf(c)]);
  let y = at('y');
  const m = at('m'), d = at('d');
  if (nums[order.indexOf('y')]!.length <= 2) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 100 || t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Two dates typed for a range, as `2026-11-03 2026-11-10` with the start first, or null. They are
 * written apart by a dash with spaces around it, as `3/11/2026 – 10/11/2026` or `3/11/2026 - 10/11/2026`,
 * or by a space alone; a range typed end first is turned round.
 */
export function readRange(s: string, lang: string): string | null {
  let parts = s.trim().split(/\s*[\u2013\u2014]\s*|\s+-\s+/);
  if (parts.length === 1) parts = s.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const [a, b] = parts.map(p => readDate(p, lang));
  if (a == null || b == null) return null;
  return a <= b ? `${a} ${b}` : `${b} ${a}`;
}

/**
 * A time typed in a language, as `09:30`, or null: `9:30`, `9.30`, `9h30`, `930`, `21`, and with am or pm,
 * `9:30 pm` or `9pm`, or the language's own words for them before or after (`9:30 p. m.`, `오후 9:30`).
 * Minutes go from 00 to 59 and hours from 0 to 23, or 1 to 12 with am or pm.
 */
export function readTime(s: string, lang = 'en'): string | null {
  let typed = words(plain(s, lang));
  for (const [w, half] of local(lang).periods) {
    if (typed.includes(w)) {
      typed = `${typed.replace(w, ' ').trim()} ${half}`;
      break;
    }
  }
  const t = /^(\d{1,2})(?:\s*[:.h]\s*(\d{2})|(\d{2}))?\s*h?\s*(?:([ap])\.?\s*m\.?)?$/i.exec(typed);
  if (t === null) return null;
  let h = Number(t[1]);
  const m = Number(t[2] ?? t[3] ?? 0);
  const half = t[4]?.toLowerCase();
  if (m > 59) return null;
  if (half !== undefined) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (half === 'p' ? 12 : 0);
  } else if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
