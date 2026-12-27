// What a user types, read in the format of a language: every language reads back what it writes (its digits,
// signs, separators, calendar and words for am and pm), and thousands only count where the language groups them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { K, type Cell } from '../src/core/index.ts';
import { editLocal, formatLocal, readDate, readLocal, readNumber, readTime } from '../src/host/locale.ts';

const LANGS = ['es', 'en', 'de-CH', 'fr', 'sv-SE', 'ar-EG', 'fa', 'en-IN', 'hi-IN-u-nu-deva', 'ko', 'ja', 'th', 'ar-SA', 'es-MX'];

test('thousands are only taken where the language groups them', () => {
  const cases: [string, string, string | null][] = [
    ['1,2,3.4', 'en', null], ['1,,234.5', 'en', null], ['12,34.5', 'en', null], ['1,234,5.6', 'en', null],
    ['1,234.5', 'en', '1234.5'], ['1,234,567', 'en', '1234567'], ['-1,234', 'en', '-1234'],
    ['1.2.3,4', 'es', null], ['1.234,5', 'es', '1234.5'], ['1.234.567', 'es', '1234567'],
    ['12,34,567.5', 'en-IN', '1234567.5'], ['1,234,567.5', 'en-IN', null], ['1,23,456', 'en-IN', '123456'],
    ['1 2 3,4', 'fr', null], ['1 234,5', 'fr', '1234.5'], ['1\u202f234,5', 'fr', '1234.5'],
    ["1'234.5", 'de-CH', '1234.5'], ['1\u2019234.5', 'de-CH', '1234.5'], ["1'2'3.4", 'de-CH', null],
    // a single other separator is still the decimal one
    ['12.5', 'es', '12.5'], ['1,5', 'en', '1.5'],
  ];
  for (const [typed, lang, want] of cases) assert.equal(readNumber(typed, lang), want, `${lang} ${typed}`);
  assert.deepEqual([readLocal('1,2,3.4', 'en'), readLocal('1.234,50 €', 'es'), readLocal('1 234,50 €', 'fr')], [null, '1234.50', '1234.50']);
});

test('a number is read in the digits, signs and separators of its language', () => {
  const cases: [string, string, string | null][] = [
    ['\u221212,5', 'sv-SE', '-12.5'], ['-\u0661\u0662\u066b\u0665', 'ar-EG', '-12.5'], ['\u061c-\u0661\u0662\u066b\u0665', 'ar-EG', '-12.5'],
    ['\u200e\u2212\u06f1\u06f2\u066b\u06f5', 'fa', '-12.5'], ['\u0967\u0968.\u096b', 'hi-IN-u-nu-deva', '12.5'],
    ['\u0661\u066c\u0662\u0663\u0664\u066b\u0665', 'ar-EG', '1234.5'], ['\u0661\u066c\u0662\u066c\u0663\u066b\u0665', 'ar-EG', null],
    ['\u0661\u066b\u0665e\u0663', 'ar-EG', '1.5e3'],
  ];
  for (const [typed, lang, want] of cases) assert.equal(readNumber(typed, lang), want, `${lang} ${typed}`);
  assert.equal(readLocal('\u200f\u0661\u0662\u0663\u0664\u066b\u0665\u0660 \u062c.\u0645.\u200f', 'ar-EG'), '1234.50');
});

test('what a language writes for a number, an amount, a date or a time reads back as the same value', () => {
  const int = (v: bigint) => ({ t: K.Integer, v }) as Cell;
  const dec = (v: number) => ({ t: K.Decimal, v }) as Cell;
  const money = { t: K.Money, v: { d: -123450n, e: 2 }, cur: '' } as unknown as Cell;
  const date = { t: K.Date, v: { y: 2026, m: 11, d: 23, time: null, zone: null } } as unknown as Cell;
  const times = [9 * 3600, 21 * 3600 + 30 * 60, 0, 12 * 3600].map(s => ({ t: K.Time, v: s * 1e9 }) as Cell);
  for (const lang of LANGS) {
    for (const v of [int(-9223372036854775808n), int(1234567n), dec(-12.5), dec(0.04), dec(1.5e300)]) {
      const shown = editLocal(v, lang);
      const want = String((v as { v: number | bigint }).v);
      assert.equal(Number(readNumber(shown, lang)), Number(want), `${lang} ${shown}`);
      if (v.t === K.Integer) assert.equal(readNumber(shown, lang), want, `${lang} ${shown}`);
    }
    assert.equal(readLocal(editLocal(money, lang), lang), '-1234.50', lang);
    assert.equal(readDate(formatLocal(date, lang)!, lang), '2026-11-23', `${lang} ${formatLocal(date, lang)}`);
    for (const t of times) {
      const shown = formatLocal(t, lang)!;
      const s = (t as { v: number }).v / 1e9;
      const want = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String((s / 60) % 60).padStart(2, '0')}`;
      assert.equal(readTime(shown, lang), want, `${lang} ${shown}`);
    }
  }
});

test('a date is written in the calendar of date!, whatever the language uses on its own', () => {
  const date = { t: K.Date, v: { y: 2026, m: 11, d: 23, time: null, zone: null } } as unknown as Cell;
  for (const lang of ['fa', 'th', 'ar-SA', 'ja-JP-u-ca-japanese']) assert.match(plainDigits(formatLocal(date, lang)!), /2026/, lang);
});

test('the words of a language for am and pm read before or after the time', () => {
  const cases: [string, string, string | null][] = [
    ['9:30 p.\u00a0m.', 'es', '21:30'], ['9:30 a. m.', 'es', '09:30'], ['\uc624\ud6c4 9:30', 'ko', '21:30'], ['\uc624\uc804 9:30', 'ko', '09:30'],
    ['\u0669:\u0663\u0660 \u0645', 'ar-EG', '21:30'], ['9:30 PM', 'en', '21:30'], ['9pm', 'en', '21:00'], ['21:30', 'ja', '21:30'],
    ['13:30 pm', 'en', null], ['9:75', 'en', null],
  ];
  for (const [typed, lang, want] of cases) assert.equal(readTime(typed, lang), want, `${lang} ${typed}`);
  assert.equal(readTime('9:30 pm'), '21:30');
});

/** The digits of the scripts these languages write in (Arabic, Persian, Devanagari, Thai) as 0-9. */
function plainDigits(s: string): string {
  const zeros = [0x660, 0x6f0, 0x966, 0xe50];
  return [...s].map(ch => {
    const z = zeros.find(z => ch.codePointAt(0)! >= z && ch.codePointAt(0)! <= z + 9);
    return z === undefined ? ch : String(ch.codePointAt(0)! - z);
  }).join('');
}
