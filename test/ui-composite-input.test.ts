// Inputs made of others: layout: in a style made from input (src/ui/dialect/parts.trb).
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { native, value, mold, form, errorField, type Cell, type ObjectCell } from '../src/core/index.ts';
import { startHost, startUi, runSource, type Host } from '../src/host/index.ts';
import { setHost } from '../src/host/browser/mount.ts';

native('show', '[root [object!]]', (_t, f) => value(f.args[0]!));
native('ui-watch', '[value [object! series! map!]]', (_t, f) => value(f.args[0]!));

let host: Host;
beforeEach(async () => {
  host = startHost({ onError: () => {}, loader: { base: 'file:///', read: href => readFile(fileURLToPath(href), 'utf8') } });
  await startUi(host);
  setHost(host);
});

async function run(src: string): Promise<string> {
  const got: Cell = await runSource(host, src).catch((e: ObjectCell) => assert.fail(form(errorField(e, 'message'))));
  return mold(got);
}

async function fails(src: string): Promise<string> {
  try {
    await runSource(host, src);
  } catch (e) {
    return form(errorField(e as ObjectCell, 'message'));
  }
  return assert.fail('it did not fail');
}

// unrelated cases: three texts, two dates, a number and a choice, and one inside another
const STYLES = `
  stylize [
    address: input [layout: [field street "Street"  row [field zip "Zip"  field town "Town"]]]
    period: input [layout: [row [date from "From"  date to "To"]]]
    amount: input [layout: [row [number sum "Amount"  choice currency "Currency" ["EUR" "USD"]]]]
    person: input [layout: [field name "Name"  address home "Home"]]
  ]
  part: function [f name] [foreach g f/pane [if g/name = name [return g]  if all [g/pane not g/parts] [if r: part g name [return r]]]  none]`;

describe('inputs made of others', () => {
  test('the form sees only its name; its value is a map of its parts, none while they are empty', async () => {
    const got = await run(`${STYLES}
      root: view [form [address home "Home"  field note "Note"]]
      fm: first root/pane
      h: first fm/pane
      before: form-values fm
      ui-input part h 'town "Lugo"
      reduce [h/style h/composed h/parts words-of before form-values fm]`);
    assert.equal(got, '[address column true [home note] #(home: #(street: none zip: none town: "Lugo") note: none)]');
  });

  test('every part empty again gives none', async () => {
    const got = await run(`${STYLES}
      root: view [form [period p "Valid"]]
      p: first root/pane/1/pane
      ui-input part p 'from "2026-01-01"
      a: p/value
      ui-input part p 'from none
      reduce [a p/value]`);
    assert.equal(got, '[#(from: 1-Jan-2026 to: none) none]');
  });

  test('set-values of the form fills the parts; none clears them', async () => {
    const got = await run(`${STYLES}
      root: view [form [amount price "Price"]]
      fm: first root/pane
      p: first fm/pane
      set-values fm #(price: #(sum: 12 currency: "USD"))
      a: reduce [get in part p 'sum 'value  get in part p 'currency 'value  p/value]
      set-values fm none
      reduce [a get in part p 'sum 'value p/value]`);
    assert.equal(got, '[[12 "USD" #(sum: 12 currency: "USD")] none none]');
  });

  test('code that gives it a value fills the parts when it is shown; an object is taken too', async () => {
    const got = await run(`${STYLES}
      root: view [address home "Home"]
      h: first root/pane
      h/value: make object! [street: "Main 1"  town: "Lugo"]
      ui-parts h
      reduce [get in part h 'street 'value  h/value]`);
    assert.equal(got, '["Main 1" #(street: "Main 1" zip: none town: "Lugo")]');
  });

  test('is gives it its value as to any input', async () => {
    const got = await run(`${STYLES}
      root: view [
        t: field "Town"
        address home "Home" is [either t/value [make map! reduce ['town t/value]] [none]]
      ]
      h: second root/pane
      root/pane/1/value: "Vigo"
      ui-react root
      get in part h 'town 'value`);
    assert.equal(got, '"Vigo"');
  });

  test('one inside another: the inner one is a part, its value a map in the map', async () => {
    const got = await run(`${STYLES}
      root: view [form [person who "Who"]]
      fm: first root/pane
      w: first fm/pane
      h: part w 'home
      ui-input part h 'zip "27001"
      ui-input part w 'name "Ana"
      reduce [words-of form-values fm  w/value]`);
    assert.equal(got, '[[who] #(name: "Ana" home: #(street: none zip: "27001" town: none))]');
  });

  test('a handler of a part sees the values of the parts', async () => {
    const got = await run(`${STYLES}
      stylize [pair-of: input [layout: [field a "A"  field b "B" on-change [seen: values]]]]
      seen: none
      root: view [form [field a "Outer A"  pair-of x "X"]]
      x: second root/pane/1/pane
      ui-input part x 'b "2"
      words-of seen`);
    assert.equal(got, '[a b]');
  });

  test('a style made from it holds the same parts, and may say its own', async () => {
    const got = await run(`${STYLES}
      stylize [
        home-address: address [text: "Home"]
        span: period [layout: [row [date from "Start"  date to "End"  field note "Note"]]]
      ]
      root: view [home-address h  span s]
      reduce [root/pane/1/style root/pane/1/text root/pane/1/parts  words-of form-values root  words-of form-values root/pane/2]`);
    assert.equal(got, '[home-address "Home" true [h s] [from to note]]');
  });

  test('a layout: in a style made from a field, or a slot in one, is an error', async () => {
    assert.match(await fails('stylize [bad: field [layout: [field a]]]'), /made from a container \(column row panel\), from input/);
    assert.match(await fails('stylize [bad: input [layout: [field a  slot]]]'), /input made of others: its layout: holds only its own faces, no slot/);
  });

  test('a value that is neither a map, an object nor none is an error', async () => {
    assert.match(await fails(`${STYLES}
      root: view [address home "Home"]
      h: first root/pane
      h/value: "Main 1"
      ui-parts h`), /address home: its value is a map of its parts or none/);
  });
  test('its on-change runs when a part changes, with value its value', async () => {
    const got = await run(`${STYLES}
      seen: copy []
      root: view [form [period p "Valid" on-change [append/only seen value]]]
      p: first root/pane/1/pane
      ui-input part p 'from "2026-01-01"
      ui-input part p 'to "2026-02-01"
      seen`);
    assert.equal(got, '[#(from: 1-Jan-2026 to: none) #(from: 1-Jan-2026 to: 1-Feb-2026)]');
  });

  test('its parts are readonly and disabled when it is, and follow it; one readonly of its own stays so', async () => {
    const got = await run(`${STYLES}
      stylize [fixed: input [layout: [field a "A" readonly  field b "B"]]]
      root: view [address home "Home" readonly  fixed x "X"  period p "P" disabled]
      h: root/pane/1  x: root/pane/2  p: root/pane/3
      ui-react root
      a: reduce [get in part h 'zip 'readonly  get in part x 'a 'readonly  get in part x 'b 'readonly  get in part p 'to 'disabled]
      h/readonly: false  x/readonly: true  p/disabled: false
      ui-react root
      reduce [a reduce [get in part h 'zip 'readonly  get in part x 'a 'readonly  get in part x 'b 'readonly  get in part p 'to 'disabled]]`);
    assert.equal(got, '[[true true false true] [false true true false]]');
  });

  test('it takes a label and a hint as any input; a label of a part may be a word of the dictionary', async () => {
    const got = await run(`${STYLES}
      stylize [span: input [layout: [row [date from 'start  date to 'end]]]]
      root: view [span s "Valid" "From the first day; the end may be left out" required]
      s: first root/pane
      reduce [s/text s/hint  s/rules/1/1  get in part s 'from 'text]`);
    assert.equal(got, '["Valid" "From the first day; the end may be left out" required start]');
  });
  test('its parts are checked only when it must be filled or has a value', async () => {
    const got = await run(`${STYLES}
      stylize [span: input [layout: [row [date from "From" required  date to "To"]]]]
      root: view [form [span s "Valid"  span t "Term" required  submit "Save"]]
      fm: first root/pane
      s: fm/pane/1  t: fm/pane/2  b: fm/pane/3
      ui-click b
      a: reduce [s/error  get in part s 'from 'error  t/error  get in part t 'from 'error  b/disabled]
      ui-input part s 'to "2026-02-01"
      ui-input part t 'from "2026-01-01"
      c: reduce [get in part s 'from 'error  t/error  b/disabled]
      ui-input part s 'from "2026-01-01"
      reduce [a c b/disabled]`);
    assert.equal(got, '[[none none "This field is required" "This field is required" true] ["This field is required" none true] false]');
  });

  test('its own rules see its whole value, the message is its own', async () => {
    const got = await run(`${STYLES}
      root: view [form [
        period p "Valid" check [any [none? value/to  none? value/from  value/to >= value/from]]
        submit "Save"
      ]]
      fm: first root/pane
      p: fm/pane/1  b: fm/pane/2
      ui-input part p 'from "2026-03-01"
      ui-input part p 'to "2026-02-01"
      ui-blur part p 'to
      a: reduce [p/touched p/error  get in part p 'to 'error  b/disabled]
      ui-input part p 'to "2026-04-01"
      reduce [a p/error b/disabled]`);
    assert.equal(got, '[[true "This value is not valid" none true] none false]');
  });

  test('a message from outside lands on it as on any input', async () => {
    const got = await run(`${STYLES}
      root: view [form [period p "Valid"  submit "Save"]]
      fm: first root/pane
      p: fm/pane/1  b: fm/pane/2
      ui-input part p 'from "2026-03-01"
      ok: field-error fm 'p "Overlaps another period"
      a: reduce [ok p/error b/disabled]
      ui-input part p 'to "2026-04-01"
      reduce [a p/error b/disabled]`);
    assert.equal(got, '[[true "Overlaps another period" true] none false]');
  });

  test('its parts keep their own rules, also those a program adds', async () => {
    const got = await run(`${STYLES}
      rule 'even-code "Enter an even code" [even? to integer! value]
      stylize [coded: input [layout: [field code "Code" even-code  field note "Note"]]]
      root: view [form [coded c "Coded"  submit "Save"]]
      fm: first root/pane
      c: fm/pane/1  b: fm/pane/2
      ui-input part c 'code "3"
      ui-blur part c 'code
      a: reduce [get in part c 'code 'error  c/error  b/disabled]
      ui-input part c 'code "4"
      reduce [a get in part c 'code 'error  b/disabled]`);
    assert.equal(got, '[["Enter an even code" none true] none false]');
  });
  test('its own rules wait until its parts break none', async () => {
    const got = await run(`${STYLES}
      stylize [span: input [layout: [row [date from "From" required  date to "To"]]]]
      root: view [form [span s "Valid" check [value/to >= value/from]  submit "Save"]]
      fm: first root/pane
      s: fm/pane/1  b: fm/pane/2
      ui-input part s 'to "2026-02-01"
      ui-click b
      a: reduce [s/error  get in part s 'from 'error]
      ui-input part s 'from "2026-03-01"
      reduce [a s/error  get in part s 'from 'error  b/disabled]`);
    assert.equal(got, '[[none "This field is required"] "This value is not valid" none true]');
  });
});
