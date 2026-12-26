// A number typed into a field, read as the browser host reads it and given to ui-input: integers keep every one
// of their 64 bits, a number too big for an integer stays a decimal, and nothing raises.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { native, value, mold, form, errorField, type ObjectCell } from '../src/core/index.ts';
import { startHost, startUi, runSource, type Host } from '../src/host/index.ts';
import { readNumber } from '../src/host/locale.ts';

native('show', '[root [object!]]', (_t, f) => value(f.args[0]!));
native('ui-watch', '[value [object! series! map!]]', (_t, f) => value(f.args[0]!));

let host: Host;
beforeEach(async () => {
  host = startHost({ onError: () => {}, loader: { base: 'file:///', read: href => readFile(fileURLToPath(href), 'utf8') } });
  await startUi(host);
  await ev('v: view [form [number n "N"  slider s "S" -9223372036854775808 9223372036854775807]]  n: v/pane/1/pane/1  s: v/pane/1/pane/2');
});

async function ev(src: string): Promise<string> {
  try {
    return mold(await runSource(host, src));
  } catch (e) {
    return assert.fail(`${src}\n  raised: ${form(errorField(e as ObjectCell, 'message'))}`);
  }
}

/** What a field holds after the user typed `text`, as the browser host hands it over. */
async function typed(field: string, text: string, lang: string): Promise<string> {
  const read = readNumber(text, lang) ?? text;
  return ev(`ui-input ${field} ${JSON.stringify(read)}  reduce [type? ${field}/value ${field}/value]`);
}

describe('a number typed into a field', () => {
  test('a whole number keeps every digit up to 64 bits, in a number field and a slider', async () => {
    for (const field of ['n', 's']) {
      assert.equal(await typed(field, '9007199254740993', 'en'), '[integer! 9007199254740993]', field);
      assert.equal(await typed(field, '1234567890123456789', 'en'), '[integer! 1234567890123456789]', field);
      assert.equal(await typed(field, '9223372036854775807', 'en'), '[integer! 9223372036854775807]', field);
      assert.equal(await typed(field, '-9223372036854775808', 'en'), '[integer! -9223372036854775808]', field);
      assert.equal(await typed(field, '-12', 'es'), '[integer! -12]', field);
    }
  });

  test('a number too big for an integer stays a decimal and raises nothing', async () => {
    assert.equal(await typed('n', '1.0e300', 'en'), '[decimal! 1.0e300]');
    assert.equal(await typed('n', '-1,5e300', 'es'), '[decimal! -1.5e300]');
    assert.equal(await typed('n', '9223372036854775808', 'en'), '[decimal! 9223372036854780000.0]');
    assert.equal(await typed('n', '1e19', 'en'), '[decimal! 10000000000000000000.0]');
    // a slider holds it within its ends
    assert.equal(await typed('s', '1.0e300', 'en'), '[integer! 9223372036854775807]');
  });

  test('a decimal that is a whole number within 64 bits becomes an integer, other decimals stay', async () => {
    assert.equal(await typed('n', '12.0', 'en'), '[integer! 12]');
    assert.equal(await typed('n', '1e5', 'en'), '[integer! 100000]');
    assert.equal(await typed('n', '12,5', 'es'), '[decimal! 12.5]');
  });

});
