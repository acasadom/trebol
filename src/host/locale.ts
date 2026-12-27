// Values in the format of a language: dates, times, numbers, percents and
// money, through Intl. It works wherever Intl does (browser or Node); the
// core keeps its own language-neutral form/mold.

import {
  K, native, value, string, form, text, formatDec, spell, ctxFind, intern, integer, decimal, percent, money, dec,
  decToNumber, I64, utcDayMs,
  type Cell, type ObjectCell, type StringCell, type WordCell, type MapCell, type Runtime,
} from '../core/index.ts';
import { separators } from './reading.ts';

export { readLocal, readNumber, readDate, readRange, readTime } from './reading.ts';

/** How much a number, a percent or an amount is, as a JavaScript number; null for anything else. */
export function amountOf(c: Cell): number | null {
  switch (c.t) {
    case K.Integer: return I64.toNumber(c.v);
    case K.Decimal: case K.Percent: return c.v;
    case K.Money: return decToNumber(c.v);
    default: return null;
  }
}

/** The digits after the point a decimal number is written with. */
function fractionDigits(n: number): number {
  const m = /\.(\d+)|e-(\d+)/.exec(String(n));
  return m === null ? 0 : m[1] !== undefined ? m[1].length : Number(m[2]);
}

/**
 * What a number that counts shows at x on its way to `to` (a text with `count`): a value of the kind of `to`,
 * with no more digits than it has, so the run reads as the number it ends on.
 */
export function countStep(to: Cell, x: number): Cell {
  switch (to.t) {
    case K.Integer: return integer(Math.round(x));
    case K.Money: return money(dec(BigInt(Math.round(x * 10 ** to.v.e)), to.v.e), to.cur);
    case K.Decimal: case K.Percent: {
      const k = 10 ** fractionDigits(to.v);
      const v = Math.round(x * k) / k;
      return to.t === K.Decimal ? decimal(v) : percent(v);
    }
    default: return to;
  }
}

/** The kinds `localize` formats; anything else shows as `form` gives it. */
export const LOCAL_KINDS: ReadonlySet<number> = new Set([K.Date, K.Time, K.Integer, K.Decimal, K.Percent, K.Money]);

const NS_PER_MS = 1e6;
const DAY_NS = 24 * 3600 * 1e9;

function safe(fn: () => string): string | null {
  try { return fn(); } catch { return null; }
}

/** A value in the format of a language tag (`es`, `en-GB`); null when it has no local format. */
export function formatLocal(c: Cell, lang: string): string | null {
  switch (c.t) {
    case K.Integer:
      return safe(() => new Intl.NumberFormat(lang).format(c.v));
    case K.Decimal:
      return withExponent(c, lang) ?? safe(() => new Intl.NumberFormat(lang, { maximumSignificantDigits: 15 }).format(c.v));
    case K.Percent:
      return withExponent(c, lang) ?? safe(() => new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 2 }).format(c.v));
    case K.Money: {
      // a decimal string keeps every digit; Intl never goes through a float
      const amount = formatDec(c.v) as unknown as number;
      const frac = { minimumFractionDigits: 2, maximumFractionDigits: Math.max(2, c.v.e) };
      return safe(() => new Intl.NumberFormat(lang, c.cur !== ''
        ? { style: 'currency', currency: c.cur, ...frac }
        : frac).format(amount));
    }
    case K.Date: {
      const d = c.v;
      const ms = utcDayMs(d.y, d.m, d.d) + (d.time ?? 0) / NS_PER_MS;
      // in the calendar of date!, whatever the language's own: what a date field shows must read back
      const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC', calendar: 'gregory' };
      if (d.time !== null) Object.assign(opts, { hour: 'numeric', minute: '2-digit' });
      // a year before 100, written short, would read as 19xx
      if (d.y < 100) return null;
      return safe(() => new Intl.DateTimeFormat(lang, opts).format(ms));
    }
    case K.Time: {
      if (c.v < 0 || c.v >= DAY_NS) return null;
      const opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' };
      if (c.v % 6e10 !== 0) opts.second = '2-digit';
      return safe(() => new Intl.DateTimeFormat(lang, opts).format(c.v / NS_PER_MS));
    }
  }
  return null;
}

/**
 * A decimal or percent so big or so small that Trebol writes it with an exponent (`1.0e300`, `1.5e-7`, `1e302%`),
 * as Trebol writes it but with the language's decimal separator (`1,0e300` in `es`); null for any other value.
 * Written out in full it would take hundreds of digits.
 */
function withExponent(c: Cell, lang: string): string | null {
  if (c.t !== K.Decimal && c.t !== K.Percent) return null;
  const f = form(c);
  return /e/i.test(f) ? f.replace('.', separators(lang).decimal) : null;
}

/** A number or amount as it is edited in a language: no thousands, the local decimal separator (`1234,50`). */
export function editLocal(c: Cell, lang: string): string {
  if (c.t === K.Integer) {
    // every digit: Intl writes a 64-bit integer exactly, as a bigint
    return safe(() => new Intl.NumberFormat(lang, { useGrouping: false }).format(c.v)) ?? form(c);
  }
  if (c.t === K.Decimal) {
    const opts = { useGrouping: false, maximumSignificantDigits: 15 };
    return withExponent(c, lang) ?? safe(() => new Intl.NumberFormat(lang, opts).format(c.v)) ?? form(c);
  }
  if (c.t !== K.Money) return c.t === K.None ? '' : form(c);
  const amount = formatDec(c.v) as unknown as number;
  const opts = { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: Math.max(2, c.v.e) };
  return safe(() => new Intl.NumberFormat(lang, opts).format(amount)) ?? formatDec(c.v);
}

/** The first day of the week in a language, 1 for Monday to 7 for Sunday. */
export function weekStart(lang: string): number {
  try {
    const loc = new Intl.Locale(lang) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay;
    if (first !== undefined) return first;
    // without week data, only regions known to start on Sunday
    return ['US', 'CA', 'MX', 'BR', 'JP', 'IL', 'PH'].includes(loc.maximize().region ?? '') ? 7 : 1;
  } catch {
    return 1;
  }
}

/** The active language: `i18n/language` of the user context, `en` if there is none. */
export function activeLanguage(rt: Runtime): string {
  const i = ctxFind(rt.lib, intern('i18n'));
  const obj = i < 0 ? null : rt.lib.vals[i]!;
  if (obj === null || obj.t !== K.Object) return 'en';
  const o = obj as ObjectCell;
  const j = ctxFind(o.ctx, intern('language'));
  const lang = j < 0 ? null : o.ctx.vals[j]!;
  if (lang?.t === K.Word || lang?.t === K.LitWord) return spell((lang as WordCell).sym);
  if (lang?.t === K.String) return text(lang as StringCell);
  return 'en';
}

/** A field of the user's `i18n` object, or null. */
function i18nField(rt: Runtime, name: string): Cell | null {
  const i = ctxFind(rt.lib, intern('i18n'));
  const obj = i < 0 ? null : rt.lib.vals[i]!;
  if (obj === null || obj.t !== K.Object) return null;
  const j = ctxFind((obj as ObjectCell).ctx, intern(name));
  return j < 0 ? null : (obj as ObjectCell).ctx.vals[j]!;
}

/** The value under a key of a map (a word or a string key, any case), or null. */
export function mapAt(m: MapCell, key: string): Cell | null {
  const d = m.s.data;
  const k = key.toLowerCase();
  for (let i = 0; i + 1 < d.length; i += 2) {
    const c = d[i]!;
    const name = c.t === K.String ? text(c as StringCell) : 'sym' in c ? spell((c as WordCell).sym) : null;
    if (name !== null && name.toLowerCase() === k) return d[i + 1]!;
  }
  return null;
}

/**
 * A text of the interface in the active language, as `tr` gives it: a string
 * as is, a text per language (a map) in the active language, then the main
 * one, then any, and a word through the dictionary `i18n/texts`.
 */
export function translate(c: Cell, rt: Runtime): string {
  if (c.t === K.String) return text(c as StringCell);
  if (c.t === K.Map) {
    const main = i18nField(rt, 'main');
    const t = mapAt(c as MapCell, activeLanguage(rt))
      ?? (main !== null && 'sym' in main ? mapAt(c as MapCell, spell((main as WordCell).sym)) : null)
      ?? (c as MapCell).s.data.find((v, i) => i % 2 === 1 && v.t === K.String)
      ?? null;
    return t === null ? '' : translate(t, rt);
  }
  if (c.t === K.Word || c.t === K.LitWord) {
    const texts = i18nField(rt, 'texts');
    const t = texts?.t === K.Map ? mapAt(texts as MapCell, spell((c as WordCell).sym)) : null;
    return t === null ? spell((c as WordCell).sym) : translate(t, rt);
  }
  return form(c);
}

/**
 * One of Trebol's own texts (the map `i18n/ui`) in the active language, with
 * `#1`, `#2`... replaced by the arguments. A key that is missing shows as is.
 */
export function uiText(rt: Runtime, key: string, ...args: string[]): string {
  const ui = i18nField(rt, 'ui');
  const t = ui?.t === K.Map ? mapAt(ui as MapCell, key) : null;
  let out = t === null ? key : translate(t, rt);
  args.forEach((a, i) => { out = out.replaceAll(`#${i + 1}`, a); });
  return out;
}

/** A value as it shows on screen in a language: local format, or `form`. */
export function shown(c: Cell, lang: string): string {
  return formatLocal(c, lang) ?? form(c);
}

/** A size in bytes as it reads in a language: 89 bytes, 12 kB, 3.4 MB. */
export function fileSize(bytes: number, lang: string): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];
  let n = bytes;
  let u = 0;
  while (n >= 1000 && u < units.length - 1) { n /= 1000; u++; }
  try {
    // short bytes read "89 byte" in English: whole words for bytes, symbols above
    const display = u === 0 ? 'long' : 'short';
    return new Intl.NumberFormat(lang, { style: 'unit', unit: units[u], unitDisplay: display, maximumFractionDigits: u === 0 ? 0 : 1 }).format(n);
  } catch {
    return `${bytes} B`;
  }
}

native('format-local', '["The value as text in the way of a language: dates, numbers, money." value [any-type!] language [word! string!]]', (_t, f) => {
  const l = f.args[1]!;
  const lang = l.t === K.String ? text(l as StringCell) : spell((l as WordCell).sym);
  return value(string(shown(f.args[0]!, lang)));
});
