// The add-on contract (docs/guides/addons.md): a JavaScript module that exports install(host), what import
// does with it, and what the host it gets holds.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { load, mold, form, errorField, context, intern, bindSeries, K, type Cell, type ObjectCell, type BlockCell } from '../src/core/index.ts';
import { startHost, runSource } from '../src/host/index.ts';
import { drawSvg } from '../src/host/draw.ts';

const fixtures = join(import.meta.dirname, 'fixtures');

function fsHost() {
  return startHost({
    onError: () => {},
    loader: { base: pathToFileURL(fixtures + '/').href, read: href => readFile(fileURLToPath(href), 'utf8') },
  });
}

const run = async (src: string, host = fsHost()) => mold(await runSource(host, src, 'x.trb'));

/** What the fixtures record. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const record = (): any => (globalThis as any).__trebolAddonSpec ?? { installs: {}, calls: [] };

/** The host the probe add-on was given, importing it first when needed. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function probeHost(): Promise<any> {
  await runSource(fsHost(), 'import %addons/probe.js', 'x.trb');
  return record().host;
}

const cell = (src: string): Cell => load(src).s.data[0]!;
const draw = (src: string) => drawSvg(load(`[${src}]`).s.data[0]!);

/** Whether a run fails with a bad-module error whose message starts with install: and says `says`. */
function badInstall(says: RegExp) {
  return (e: ObjectCell) => {
    const id = form(errorField(e, 'id'));
    const message = form(errorField(e, 'message'));
    assert.equal(id, 'bad-module');
    assert.ok(message.startsWith('install:'), `message starts with install: ${message}`);
    assert.match(message, says);
    return true;
  };
}

describe('install runs once', () => {
  test('the first import calls install, before import gives its value', async () => {
    assert.equal(await run('p: import %addons/probe.js p/installs'), '1');
  });

  test('later imports, by the same program or another host, do not call it again', async () => {
    const first = await probeHost();
    assert.equal(await run('p: import %addons/probe.js q: import %addons/probe.js reduce [same? p q p/installs]'), '[true 1]');
    const other = fsHost();
    assert.equal(await run('p: import %addons/probe.js p/installs', other), '1');
    assert.equal(record().installs.probe, 1);
    assert.equal(record().host, first, 'the host kept is the one the only install got');
  });

  test('a module that imports the add-on and a program that imports it too: install runs once', async () => {
    assert.equal(await run('import %addons/uses-probe.trb p: import %addons/probe.js reduce [same? probe p p/installs]'), '[true 1]');
    assert.equal(record().installs.probe, 1);
  });

  test('an install that gives a promise is waited for before import gives its value', async () => {
    const host = fsHost();
    assert.equal(await run('s: import %addons/slow.js s/ready', host), 'true');
    const r = draw('slow-dot');
    assert.equal(r.error, null);
    assert.equal(r.kids.length, 1);
    assert.equal(r.kids[0]!.tag, 'circle');
  });
});

describe('install is not a word', () => {
  test('every other export is a word of the module, install is not', async () => {
    assert.equal(await run('p: import %addons/probe.js sort words-of p'), '[add-up host-version installs label]');
    assert.equal(await run('p: import %addons/probe.js reduce [p/add-up 2 3 p/label]'), '[5 "probe"]');
  });

  test('an install that gives a promise is no word either', async () => {
    assert.equal(await run('s: import %addons/slow.js sort words-of s'), '[ready]');
  });
});

describe('an exception is an import error', () => {
  test('install that throws: bad-module whose message starts with install:, caught by try; the host goes on', async () => {
    const host = fsHost();
    assert.equal(await run('e: try [import %addons/throws.js] e/id', host), 'bad-module');
    const message = await run('e: try [import %addons/throws.js] e/message', fsHost());
    assert.match(message, /^"install:.*no luck"$/);
    assert.equal(await run('p: import %addons/probe.js p/add-up 1 2', host), '3');
    // what the add-on registered before failing is not undone
    const r = draw('half-done');
    assert.equal(r.error, null);
    assert.equal(r.kids.length, 1);
    assert.equal(r.kids[0]!.tag, 'circle');
  });

  test('install whose promise rejects: bad-module, install:', async () => {
    await assert.rejects(runSource(fsHost(), 'import %addons/rejects.js', 'x.trb'), badInstall(/it said no/));
  });

  test('an add-on that takes a command name the dialect has is an import error, and box stays box', async () => {
    await assert.rejects(runSource(fsHost(), 'import %addons/takes-box.js', 'x.trb'), badInstall(/./));
    const r = draw('box 0x0 4x4');
    assert.equal(r.error, null);
    assert.equal(r.kids[0]!.tag, 'rect');
  });
});

describe('host.version', () => {
  test('is 1', async () => {
    assert.equal(await run('p: import %addons/probe.js p/host-version'), '1');
    assert.equal((await probeHost()).version, 1);
  });

  test('an add-on that needs a later version throws, and import fails with install:', async () => {
    await assert.rejects(runSource(fsHost(), 'import %addons/needs-v2.js', 'x.trb'), badInstall(/needs host version 2, got 1/));
  });
});

describe('host.core reads values', () => {
  test('K holds the datatype ids', async () => {
    const h = await probeHost();
    assert.equal(h.core.K.Pair, K.Pair);
    assert.equal(h.core.K.Word, K.Word);
    assert.equal(h.core.K.Block, K.Block);
    assert.equal(cell('3x4').t, h.core.K.Pair);
  });

  test('spell gives a symbol as written; word gives a word or lit-word in lower case, null otherwise', async () => {
    const h = await probeHost();
    const w = cell('Mixed') as Cell & { sym: number };
    assert.equal(h.core.spell(w.sym), 'Mixed');
    assert.equal(h.core.word(w), 'mixed');
    assert.equal(h.core.word(cell("'Shout")), 'shout');
    assert.equal(h.core.word(cell('"text"')), null);
    assert.equal(h.core.word(cell('3')), null);
    assert.equal(h.core.word(cell('[a]')), null);
    assert.equal(h.core.word(cell('set:')), null);
  });

  test('number gives integers and decimals within ±1e15, null for anything else or nothing', async () => {
    const h = await probeHost();
    assert.equal(h.core.number(cell('3')), 3);
    assert.equal(h.core.number(cell('0')), 0);
    assert.equal(h.core.number(cell('-7')), -7);
    assert.equal(h.core.number(cell('2.5')), 2.5);
    assert.equal(h.core.number(cell('-0.25')), -0.25);
    assert.equal(h.core.number(cell('1e20')), 1e15);
    assert.equal(h.core.number(cell('-1e300')), -1e15);
    assert.equal(h.core.number(cell('9223372036854775807')), 1e15);
    assert.equal(h.core.number(cell('-9223372036854775808')), -1e15);
    assert.equal(h.core.number(cell('"3"')), null);
    assert.equal(h.core.number(cell('3x4')), null);
    assert.equal(h.core.number(cell('50%')), null);
    assert.equal(h.core.number(cell('three')), null);
    assert.equal(h.core.number(undefined), null, 'past the end of a block there is no number');
  });

  test('getWord gives what a word is set to, null when it is set to nothing', async () => {
    const h = await probeHost();
    const blk = load('[size other]').s.data[0]! as BlockCell;
    bindSeries(blk.s, context([intern('size')], [cell('42')]));
    const got = h.core.getWord(blk.s.data[0]!);
    assert.equal(mold(got), '42');
    assert.equal(h.core.getWord(blk.s.data[1]!), null);
  });
});

describe('host.address', () => {
  test('a file or a url gives the address it loads from; anything else null', async () => {
    const h = await probeHost();
    assert.match(h.address(cell('%pics/a.png')), /pics\/a\.png$/);
    assert.equal(h.address(cell('http://example.com/a.png?s=2')), 'http://example.com/a.png?s=2');
    assert.match(h.address(cell('%"a b.png"')), /a%20b\.png$/);
    assert.equal(h.address(cell('"a.png"')), null);
    assert.equal(h.address(cell('12')), null);
    assert.equal(h.address(cell('pic')), null);
  });
});

describe('host.draw helpers', () => {
  test('svgEl makes an element and rounds its numbers to 2 decimals', async () => {
    const h = await probeHost();
    const kid = h.draw.svgEl('tspan', {}, [], 'hi');
    const e = h.draw.svgEl('g', { x: 1.23456, y: -7.899, label: 'a.12345' }, [kid]);
    assert.equal(e.tag, 'g');
    assert.equal(Number(e.attrs.x), 1.23);
    assert.equal(Number(e.attrs.y), -7.9);
    assert.equal(e.attrs.label, 'a.12345');
    assert.equal(e.kids[0].text, 'hi');
  });

  test('bounded keeps a number within ±1e15', async () => {
    const h = await probeHost();
    assert.equal(h.draw.bounded(5), 5);
    assert.equal(h.draw.bounded(-5), -5);
    assert.equal(h.draw.bounded(0), 0);
    assert.equal(h.draw.bounded(1e20), 1e15);
    assert.equal(h.draw.bounded(-Infinity), -1e15);
  });

  test('color gives a color word as CSS, null for off, undefined for no color', async () => {
    const h = await probeHost();
    assert.equal(h.draw.color('red'), 'var(--tb-c-red)');
    assert.equal(h.draw.color('primary'), 'var(--tb-primary)');
    assert.equal(h.draw.color('off'), null);
    assert.equal(h.draw.color('splat'), undefined);
    assert.equal(h.draw.color('linear'), undefined);
  });

  test('seeThrough shows part of a color, as a percent after a pen does', async () => {
    const h = await probeHost();
    assert.equal(h.draw.seeThrough('var(--tb-c-red)', 0.5), 'color-mix(in oklch, var(--tb-c-red) 50%, transparent)');
  });

  test('isCommand knows the dialect commands, and nothing else here', async () => {
    const h = await probeHost();
    for (const w of ['pen', 'fill-pen', 'box', 'circle', 'text', 'push', 'translate']) assert.equal(h.draw.isCommand(w), true, w);
    for (const w of ['splat', 'red', 'shadow', 'clip', 'image']) assert.equal(h.draw.isCommand(w), false, w);
  });

  test('DrawError is an Error', async () => {
    const h = await probeHost();
    const e = new h.draw.DrawError('draw: oops');
    assert.ok(e instanceof Error);
    assert.equal(e.message, 'draw: oops');
  });

  test('matrix: identity, times, inverse, translated, scaled', async () => {
    const h = await probeHost();
    const M = h.draw.matrix;
    const t = M.translated(3, 4);
    assert.deepEqual(M.times(M.IDENTITY, t), t);
    assert.deepEqual(M.times(t, M.IDENTITY), t);
    const near = (a: object, b: object) => {
      const x = Object.values(a) as number[], y = Object.values(b) as number[];
      return x.length === y.length && x.every((v, i) => Math.abs(v - y[i]!) < 1e-9);
    };
    const s = M.scaled(2, 5);
    assert.ok(near(M.times(s, M.inverse(s)), M.IDENTITY));
    assert.ok(near(M.times(M.inverse(t), t), M.IDENTITY));
    assert.notDeepEqual(M.times(t, s), M.times(s, t));
    assert.notDeepEqual(M.scaled(2, 5), M.IDENTITY);
  });
});
