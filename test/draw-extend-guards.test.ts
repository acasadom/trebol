// What extend and drawSvg guard against in an add-on (docs/guides/addons.md, "Extending the draw dialect"):
// the same add-on twice, names that clash, and an add-on that misbehaves while drawing.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../src/core/index.ts';
import { host } from '../src/host/addons.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import { drawForm } from '../src/host/draw-ext.ts';
import { install as installPaint } from '../src/host/paint-install.ts';

const draw = (src: string) => drawSvg(load(`[${src}]`).s.data[0]!);
const count = (s: string, part: string) => s.split(part).length - 1;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A copy of one add-on: new functions each time, as two loads of the same file give. */
function copy(name: string, shaded: string[]) {
  return {
    name,
    commands: { dot: { form: 'dot', read: (at: Any) => { at.into.push(host.draw.svgEl('circle', at.shade({ r: 1 }))); return at.i; } } },
    pens: [{ names: ['hatch'], form: 'hatch', says: 'a hatch', read: (_d: Any, i: number) => ({ url: 'url(#h)', i: i + 1 }) }],
    shade: (a: Any) => { shaded.push(name); a['data-n'] = (Number(a['data-n'] ?? 0) + 1); },
  };
}

describe('the same add-on twice', () => {
  test('a second copy under the same name replaces the first: hooks run once, forms and errors say it once', () => {
    const shaded: string[] = [];
    host.draw.extend(copy('twice', shaded));
    host.draw.extend(copy('twice', shaded));
    const r = draw('dot box 0x0 1x1');
    assert.equal(r.error, null);
    assert.deepEqual(r.kids.map((e: El) => e.attrs['data-n']), ['1', '1']);
    assert.equal(shaded.length, 2);
    assert.equal(count(drawForm('pen'), 'or pen hatch'), 1);
    assert.equal(count(draw('pen splat').error!, 'a hatch'), 1);
  });

  test('paint installed twice gives the same errors and filters as once', () => {
    installPaint(host);
    const once = draw('shadow 2x2 4 black box 0x0 4x4');
    const form = drawForm('fill-pen');
    installPaint(host);
    assert.deepEqual(draw('shadow 2x2 4 black box 0x0 4x4'), once);
    assert.equal(drawForm('fill-pen'), form);
    assert.equal(count(form, 'linear'), 1);
    assert.equal(count(draw('pen splat').error!, 'a gradient'), 1);
  });

  test('a command or pen kind another add-on has is refused, and the first keeps it', () => {
    host.draw.extend({ name: 'owner', commands: { mine: { form: 'mine', read: (at: Any) => at.i } } });
    assert.throws(() => host.draw.extend({ name: 'thief', commands: { mine: { form: 'mine', read: (at: Any) => at.i } } }),
      /the command mine comes from the add-on owner/);
    assert.throws(() => host.draw.extend({ name: 'thief', pens: [{ names: ['hatch'], form: '', says: '', read: (_d: Any, i: number) => ({ url: '', i }) }] }),
      /the pen kind hatch comes from the add-on twice/);
    assert.equal(draw('mine').error, null);
  });

  test('extend without a name is refused', () => {
    for (const name of [undefined, '', 3]) {
      assert.throws(() => host.draw.extend({ name, commands: {} } as Any), /extend takes the add-on's name/);
    }
  });
});

describe('an add-on that throws while drawing', () => {
  const bug = (what: unknown) => () => { throw what; };
  const after = (parts: Any, src: string) => {
    host.draw.extend({ name: 'buggy', ...parts });
    try { return draw(src); } finally { host.draw.extend({ name: 'buggy' }); }
  };

  test("a command's read: the drawing's error names the command, and drawing stops there", () => {
    const r = after({ commands: { oops: { form: 'oops', read: bug(new TypeError('x is not a function')) } } }, 'box 0x0 1x1 oops box 0x0 2x2');
    assert.equal(r.error, 'draw: oops: x is not a function');
    assert.equal(r.kids.length, 1);
  });

  test('something thrown that is no Error says what it is', () => {
    assert.equal(after({ commands: { oops: { form: 'oops', read: bug('just text') } } }, 'oops').error, 'draw: oops: just text');
    assert.equal(after({ commands: { oops: { form: 'oops', read: bug(undefined) } } }, 'oops').error, 'draw: oops: undefined');
  });

  test("a pen kind's read: the error names pen or fill-pen", () => {
    const pens = [{ names: ['broken'], form: 'broken', says: 'broken', read: bug(new RangeError('bad')) }];
    assert.equal(after({ pens }, 'pen broken box 0x0 1x1').error, 'draw: pen: bad');
    assert.equal(after({ pens }, 'fill-pen broken').error, 'draw: fill-pen: bad');
  });

  test('a stroke or shade hook: the error names the command drawing', () => {
    assert.equal(after({ stroke: bug(new Error('no stroke')) }, 'pen red circle 1x1 1').error, 'draw: circle: no stroke');
    assert.equal(after({ shade: bug(new Error('no shade')) }, 'text 0x0 "a"').error, 'draw: text: no shade');
  });

  test('a DrawError of its own stays as it is', () => {
    const r = after({ commands: { oops: { form: 'oops', read: bug(new host.draw.DrawError('draw: oops is upset')) } } }, 'oops');
    assert.equal(r.error, 'draw: oops is upset');
  });

  test('after the error the add-on is gone and drawing works again', () => {
    assert.equal(draw('pen red circle 1x1 1 text 0x0 "a"').error, null);
  });
});

describe('what a read gives back', () => {
  const after = (parts: Any, src: string) => {
    host.draw.extend({ name: 'gives', ...parts });
    try { return draw(src); } finally { host.draw.extend({ name: 'gives' }); }
  };
  const cmdGiving = (r: (at: Any) => unknown) => ({ commands: { back: { form: 'back number', read: r } } });

  test('a command position before its own, past the block, or no whole number: an error, never a loop', () => {
    for (const r of [(at: Any) => at.i - 1, (at: Any) => at.d.length + 1, () => NaN, () => undefined, (at: Any) => at.i + 0.5, (at: Any) => String(at.i + 1)]) {
      assert.equal(after(cmdGiving(r), 'back 1 box 0x0 1x1').error, 'draw: back is written back number');
    }
  });

  test('at.i itself and the end of the block are fine', () => {
    assert.equal(after(cmdGiving((at: Any) => at.i), 'back').error, null);
    assert.equal(after(cmdGiving((at: Any) => at.d.length), 'back 1 2 3').error, null);
  });

  test('a pen kind position not past its word, past the block, or no paint: an error', () => {
    const kind = (g: (d: Any, i: number) => unknown) => ({ pens: [{ names: ['odd'], form: 'odd', says: 'odd', read: g }] });
    for (const g of [(_d: Any, i: number) => ({ url: 'u', i }), (_d: Any, i: number) => ({ url: 'u', i: i - 1 }),
      (d: Any) => ({ url: 'u', i: d.length + 1 }), () => ({ url: 'u' }), (_d: Any, i: number) => ({ url: 3, i: i + 1 }),
      () => null, () => 'url(#x)']) {
      assert.match(after(kind(g), 'pen odd box 0x0 1x1').error!, /^draw: pen is written pen color \[percent\], .*or pen odd$/);
    }
    assert.equal(after(kind((_d: Any, i: number) => ({ url: 'url(#x)', i: i + 1 })), 'fill-pen odd box 0x0 1x1').kids[0]!.attrs['fill'], 'url(#x)');
  });

  test('a stroke hook that gives no pen, no null and no undefined: an error naming the command', () => {
    assert.equal(after({ stroke: () => 7 }, 'pen red box 0x0 1x1').error, 'draw: box: the stroke hook gives 7, not a pen');
  });
});

describe('names an add-on gives', () => {
  const cmd = { form: 'x', read: (at: Any) => at.i };
  const kind = (names: string[]) => ({ names, form: 'x', says: 'x', read: (_d: Any, i: number) => ({ url: 'u', i: i + 1 }) });

  test('a command name that is not lowercase is refused: words are read lowercase, so it would never be reached', () => {
    assert.throws(() => host.draw.extend({ name: 'cased', commands: { Star: cmd } }), /draw: command names are lowercase, not Star/);
    assert.throws(() => host.draw.extend({ name: 'cased', commands: { Box: cmd } }), /draw: command names are lowercase, not Box/);
    assert.throws(() => host.draw.extend({ name: 'cased', commands: { '': cmd } }), /draw: command names are lowercase, not $/);
    assert.equal(draw('box 0x0 1x1').kids[0]!.tag, 'rect');
  });

  test('a pen kind name that is not lowercase, or is a color or off, is refused', () => {
    assert.throws(() => host.draw.extend({ name: 'cased', pens: [kind(['Dots'])] }), /draw: pen kind names are lowercase, not Dots/);
    for (const w of ['red', 'primary', 'off']) {
      assert.throws(() => host.draw.extend({ name: 'cased', pens: [kind([w])] }), new RegExp(`draw: ${w} is a color, not a pen kind`));
    }
    assert.equal(draw('pen red box 0x0 1x1').kids[0]!.attrs['stroke'], 'var(--tb-c-red)');
  });

  test('a refused extend registers nothing of it', () => {
    assert.throws(() => host.draw.extend({ name: 'cased', commands: { fine: cmd, Bad: cmd } }));
    assert.equal(draw('fine').error, 'draw: unknown command fine');
  });
});

describe('the state an add-on sees', () => {
  const seen: Any[] = [];
  const after = (parts: Any, src: string) => {
    host.draw.extend({ name: 'peek', ...parts });
    try { return draw(src); } finally { host.draw.extend({ name: 'peek' }); }
  };

  test('at.st holds only ext, m and space, and setting anything on it changes nothing drawn', () => {
    seen.length = 0;
    const r = after({ commands: { meddle: { form: 'meddle', read: (at: Any) => {
      seen.push(Object.keys(at.st).sort());
      try { at.st.pen = 'var(--evil)'; at.st.m = [9, 9, 9, 9, 9, 9]; } catch { /* frozen */ }
      return at.i;
    } } } }, 'pen red meddle box 0x0 1x1 rotate 10 meddle circle 1x1 1');
    assert.equal(r.error, null);
    assert.deepEqual(seen, [['ext', 'm', 'space'], ['ext', 'm', 'space']]);
    const shapes = all(r.kids).filter(e => e.tag === 'rect' || e.tag === 'circle');
    assert.deepEqual(shapes.map(e => e.attrs['stroke']), ['var(--tb-c-red)', 'var(--tb-c-red)']);
    assert.equal(r.kids[1]!.attrs['transform'], 'rotate(10)');
  });

  test("the shade hook's st is the same view; its ext is the live one, so slots set by commands show", () => {
    seen.length = 0;
    const r = after({
      commands: { tag: { form: 'tag word', read: (at: Any) => { at.st.ext['peek.tag'] = host.core.word(at.d[at.i]); return at.i + 1; } } },
      shade: (a: Any, st: Any) => {
        seen.push(Object.keys(st).sort());
        try { st.pen = 'var(--evil)'; } catch { /* frozen */ }
        if (st.ext['peek.tag'] !== undefined) a['data-tag'] = st.ext['peek.tag'];
      },
    }, 'pen red box 0x0 1x1 tag hi box 0x0 1x1');
    assert.equal(r.error, null);
    assert.deepEqual(seen[0], ['ext', 'm', 'space']);
    assert.deepEqual(r.kids.map(e => [e.attrs['stroke'], e.attrs['data-tag']]), [['var(--tb-c-red)', undefined], ['var(--tb-c-red)', 'hi']]);
  });
});

/** Every element of the tree, depth first. */
function all(els: El[]): El[] {
  const out: El[] = [];
  const walk = (es: El[]): void => { for (const e of es) { out.push(e); walk(e.kids); } };
  walk(els);
  return out;
}
