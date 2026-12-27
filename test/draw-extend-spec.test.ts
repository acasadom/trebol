// Extending the draw dialect from an add-on (docs/guides/addons.md, "Extending the draw dialect"): commands
// and what `at` holds, pen kinds, and the stroke and shade hooks, seen on the elements drawSvg returns.
// The add-ons registered here stay for the rest of this file, as they would on a page.

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { load } from '../src/core/index.ts';
import { startHost, runSource } from '../src/host/index.ts';
import { drawSvg, type El, type Spread } from '../src/host/draw.ts';

const fixtures = join(import.meta.dirname, 'fixtures');
const fsHost = () => startHost({
  onError: () => {},
  loader: { base: pathToFileURL(fixtures + '/').href, read: href => readFile(fileURLToPath(href), 'utf8') },
});

const draw = (src: string, spread?: Spread, ids?: string) => drawSvg(load(`[${src}]`).s.data[0]!, spread, ids);

/** Every element of the tree, depth first. */
function all(els: El[]): El[] {
  const out: El[] = [];
  const walk = (es: El[]): void => { for (const e of es) { out.push(e); walk(e.kids); } };
  walk(els);
  return out;
}
const texts = (els: El[]) => all(els).filter(e => e.tag === 'desc').map(e => e.text);
const hasPoint = (ps: number[][], x: number, y: number) => ps.some(p => Math.abs(p[0]! - x) < 1e-9 && Math.abs(p[1]! - y) < 1e-9);
const near = (a: object, b: object) => {
  const x = Object.values(a) as number[], y = Object.values(b) as number[];
  return x.length === y.length && x.every((v, i) => Math.abs(v - y[i]!) < 1e-9);
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const record = (): Any => (globalThis as Any).__trebolAddonSpec;
let h: Any;
const log: Any[] = [];
const strokes: Any[] = [];

/** A command that reads nothing after its word and puts a desc with `text` where it draws. */
const say = (text: (at: Any) => string) => ({ form: 'say', read(at: Any) { at.into.push(h.draw.svgEl('desc', {}, [], text(at))); return at.i; } });

before(async () => {
  await runSource(fsHost(), 'import %addons/probe.js import %addons/star.js import %addons/hooks-a.js import %addons/hooks-b.js', 'x.trb');
  h = record().host;
  h.draw.extend({
    name: 'spec',
    commands: {
      'probe-at': {
        form: 'probe-at number',
        read(at: Any) {
          log.push({ i: at.i, next: h.core.number(at.d[at.i]), size: at.d.length, spread: at.spread, kit: at.kit, into: at.into, st: at.st });
          return at.i + 1;
        },
      },
      where: { form: 'where', read(at: Any) { log.push({ m: at.st.m, space: at.st.space }); return at.i; } },
      'mark-shade': {
        form: 'mark-shade word',
        read(at: Any) { at.st.ext['t.shade'] = h.core.word(at.d[at.i]); return at.i + 1; },
      },
      'add-item': {
        form: 'add-item word',
        read(at: Any) { at.st.ext['t.list'] = [...(at.st.ext['t.list'] ?? []), h.core.word(at.d[at.i])]; return at.i + 1; },
      },
      'show-list': say(at => (at.st.ext['t.list'] ?? []).join(',')),
      'group-with': {
        form: 'group-with word [commands]',
        read(at: Any) { at.nest(at.d[at.i + 1], { ...at.st.ext, 't.shade': h.core.word(at.d[at.i]) }); return at.i + 2; },
      },
      'group-plain': { form: 'group-plain [commands]', read(at: Any) { at.nest(at.d[at.i], { ...at.st.ext }); return at.i + 1; } },
      'group-raw': { form: 'group-raw [commands]', read(at: Any) { at.nest(at.d[at.i], at.st.ext); return at.i + 1; } },
      'open-shape': {
        form: 'open-shape',
        read(at: Any) { at.into.push(h.draw.svgEl('polyline', { points: '0,0 4,4', ...at.paint(false, [[0, 0], [4, 4]]) })); return at.i; },
      },
      'closed-shape': {
        form: 'closed-shape',
        read(at: Any) { at.into.push(h.draw.svgEl('polygon', { points: '0,0 4,0 4,4', ...at.paint(true, [[0, 0], [4, 0], [4, 4]]) })); return at.i; },
      },
      'not-shape': { form: 'not-shape', read(at: Any) { at.into.push(h.draw.svgEl('use', at.shade({ href: '#x' }))); return at.i; } },
      'use-id': {
        form: 'use-id',
        read(at: Any) {
          const id = `${at.kit.ids}-${++at.kit.count}`;
          at.kit.defs.push(h.draw.svgEl('pattern', { id }));
          at.into.push(h.draw.svgEl('rect', { fill: `url(#${id})` }));
          return at.i;
        },
      },
      tally: say(at => { const n = (at.kit.store.get('t.tally') ?? 0) + 1; at.kit.store.set('t.tally', n); return String(n); }),
      mk: say(at => String(at.mark())),
      boom: { form: 'boom', read() { throw new h.draw.DrawError('draw: boom went off'); } },
    },
    pens: [{
      names: ['dots', 'dotted'],
      form: 'dots color',
      says: 'a pattern: dots',
      read(d: Any, i: number, _spread: Any, kit: Any) {
        const j = h.core.word(d[i]) === 'dots' || h.core.word(d[i]) === 'dotted' ? i + 1 : i;
        const c = d[j] === undefined ? undefined : h.draw.color(h.core.word(d[j]));
        if (c === undefined || c === null) throw new h.draw.DrawError('draw: dots takes a color');
        const id = `${kit.ids}-${++kit.count}`;
        kit.defs.push(h.draw.svgEl('pattern', { id, 'data-color': c }));
        return { url: `url(#${id})`, i: j + 1 };
      },
    }],
    stroke(pen: string, points: number[][], width: number, kit: Any) {
      if (pen !== 'var(--tb-c-maroon)') return undefined;
      strokes.push({ points, width, kit });
      return 'var(--tb-c-teal)';
    },
    shade(attrs: Any, st: Any) {
      if (st.ext['t.shade'] !== undefined && st.ext['t.shade'] !== null) attrs['data-t'] = st.ext['t.shade'];
    },
  });
});

describe('a command from an add-on', () => {
  test('the star add-on draws a star with the fill in force, 5 points unless told', () => {
    const r = draw('fill-pen gold star 50x50 40 star 50x50 40 6 box 0x0 1x1');
    assert.equal(r.error, null);
    assert.deepEqual(r.kids.map(e => e.tag), ['polygon', 'polygon', 'rect']);
    assert.equal(String(r.kids[0]!.attrs['points']).split(' ').length, 10);
    assert.equal(String(r.kids[1]!.attrs['points']).split(' ').length, 12);
    assert.equal(r.kids[0]!.attrs['fill'], 'var(--tb-c-gold)');
    assert.equal(String(r.kids[0]!.attrs['points']).split(' ')[0], '50,10');
  });

  test('star: spread, zero and huge radius', () => {
    assert.equal(String(draw('star 50x50 40', { x: 2, y: 1 }).kids[0]!.attrs['points']).split(' ')[0], '100,10');
    const zero = draw('star 10x10 0');
    assert.equal(zero.error, null);
    assert.ok(String(zero.kids[0]!.attrs['points']).split(' ').every(p => p === '10,10'));
    const huge = draw('star 0x0 1e20');
    assert.equal(huge.error, null);
    assert.ok(String(huge.kids[0]!.attrs['points']).split(/[ ,]/).every(n => Number.isFinite(Number(n))));
  });

  test("the add-on's own errors stop the drawing", () => {
    for (const src of ['star', 'star 50x50', 'star "x" 3', 'star 50x50 "r"']) {
      assert.equal(draw(src).error, 'draw: star is written star center radius [points]', src);
    }
  });

  test('at.i is the position after the word, at.d the cells; read gives the position after what it read', () => {
    log.length = 0;
    const r = draw('box 0x0 1x1 probe-at 7 circle 1x1 1', { x: 2, y: 3, view: [100, 50] }, 'cv9');
    assert.equal(r.error, null);
    assert.deepEqual(r.kids.map(e => e.tag), ['rect', 'circle']);
    assert.equal(log[0].i, 4);
    assert.equal(log[0].next, 7);
    assert.equal(log[0].size, 8);
    assert.equal(log[0].spread.x, 2);
    assert.equal(log[0].spread.y, 3);
    assert.deepEqual(log[0].spread.view, [100, 50]);
    assert.equal(log[0].kit.ids, 'cv9');
    assert.ok(log[0].kit.store instanceof Map);
    assert.ok(Array.isArray(log[0].kit.defs));
    assert.ok(Array.isArray(log[0].into));
    assert.equal(typeof log[0].st.ext, 'object');
  });

  test('a read that gives back at.i reads nothing: the next cell is the next command', () => {
    assert.equal(draw('where 7').error, 'draw: a command was expected, not a number');
  });

  test('at.st.m and at.st.space follow the transforms before the command, and push ends them', () => {
    log.length = 0;
    const r = draw('where translate 5x7 where push [scale 2 3 where] where rotate 30 where');
    assert.equal(r.error, null);
    const M = h.draw.matrix;
    const [m0, m1, m2, m3, m4] = log;
    assert.ok(near(m0.m, M.IDENTITY));
    assert.ok(near(m1.m, M.translated(5, 7)));
    assert.notEqual(m1.space, m0.space);
    const t = M.translated(5, 7), s = M.scaled(2, 3);
    assert.ok(near(m2.m, M.times(t, s)) || near(m2.m, M.times(s, t)));
    assert.notEqual(m2.space, m1.space);
    assert.notEqual(m2.space, m0.space);
    assert.ok(near(m3.m, m1.m), 'after the push the transform is the one before it');
    assert.equal(m3.space, m1.space);
    assert.ok(!near(m4.m, m1.m));
    assert.notEqual(m4.space, m1.space);
  });

  test('an add-on name given again replaces what it registered', () => {
    h.draw.extend({ name: 'dup', commands: { dup: say(() => 'one'), gone: say(() => 'gone') } });
    assert.deepEqual(texts(draw('dup').kids), ['one']);
    h.draw.extend({ name: 'dup', commands: { dup: say(() => 'two') } });
    assert.deepEqual(texts(draw('dup').kids), ['two']);
    assert.equal(draw('gone').error, 'draw: unknown command gone');
  });

  test("a name the dialect has as its own is an error, and the dialect's command stays", () => {
    for (const name of ['pen', 'box', 'push', 'translate']) {
      assert.throws(() => h.draw.extend({ name: 'taken', commands: { [name]: say(() => 'taken') } }), new RegExp(`draw already has a command ${name}`));
    }
    const r = draw('pen red box 0x0 2x2 push [translate 1x1 circle 0x0 1]');
    assert.equal(r.error, null);
    assert.equal(r.kids[0]!.tag, 'rect');
    assert.equal(r.kids[0]!.attrs['stroke'], 'var(--tb-c-red)');
    assert.equal(texts(r.kids).length, 0);
  });

  test("a DrawError from read is the drawing's error and drawing stops there", () => {
    const r = draw('box 0x0 1x1 boom box 2x2 3x3');
    assert.equal(r.error, 'draw: boom went off');
    assert.deepEqual(all(r.kids).map(e => e.tag), ['rect']);
    assert.equal(draw('push [boom] box 0x0 1x1').error, 'draw: boom went off');
    assert.equal(draw('group-plain [boom]').error, 'draw: boom went off');
  });

  test('isCommand sees the commands of add-ons, not pen kinds', () => {
    for (const w of ['star', 'tally', 'probe-at', 'box']) assert.equal(h.draw.isCommand(w), true, w);
    for (const w of ['dots', 'splat', 'gold']) assert.equal(h.draw.isCommand(w), false, w);
  });

  test('kit.store is shared by the whole drawing, push and nest too, and new for each drawing', () => {
    assert.deepEqual(texts(draw('tally tally push [tally] group-plain [tally]').kids), ['1', '2', '3', '4']);
    assert.deepEqual(texts(draw('tally').kids), ['1']);
  });

  test('ids from kit.ids and kit.count are the canvas own and never repeat; defs go in the defs', () => {
    const r = draw('use-id use-id push [use-id]', undefined, 'cv3');
    assert.equal(r.error, null);
    const ids = all(r.kids).filter(e => e.tag === 'pattern').map(e => String(e.attrs['id']));
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 3);
    for (const id of ids) assert.ok(id.startsWith('cv3-'), id);
    const defs = r.kids.find(e => e.tag === 'defs')!;
    assert.ok(defs, 'a defs element');
    assert.deepEqual(defs.kids.map(e => e.attrs['id']), ids);
    const fills = all(r.kids).filter(e => e.tag === 'rect').map(e => e.attrs['fill']);
    assert.deepEqual(fills, ids.map(id => `url(#${id})`));
  });

  test('at.mark gives the next number each time', () => {
    const [a, b] = texts(draw('mk mk').kids).map(Number);
    assert.equal(b, a! + 1);
  });

  test('at.paint: an open shape is never filled, a closed one takes the fill; both take pen and line', () => {
    const r = draw('fill-pen red pen blue line-width 3 open-shape closed-shape box 0x0 4x4');
    assert.equal(r.error, null);
    const [open, closed, box] = r.kids;
    assert.equal(open!.attrs['fill'], 'none');
    assert.equal(closed!.attrs['fill'], 'var(--tb-c-red)');
    for (const k of ['stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']) {
      assert.equal(String(closed!.attrs[k]), String(box!.attrs[k]), k);
      assert.equal(String(open!.attrs[k]), String(box!.attrs[k]), k);
    }
  });
});

describe('the add-ons state: at.st.ext', () => {
  test('a key set holds for the rest of the block; push starts with a copy', () => {
    assert.deepEqual(texts(draw('show-list add-item a show-list push [add-item b show-list] show-list').kids), ['', 'a', 'a,b', 'a']);
  });

  test('at.nest draws in a group with the state given; what it sets ends with it', () => {
    assert.deepEqual(texts(draw('add-item a group-plain [show-list add-item b show-list] show-list').kids), ['a', 'a,b', 'a']);
  });

  test('at.nest given the very state in force still starts with a copy', () => {
    assert.deepEqual(texts(draw('add-item a group-raw [add-item b show-list] show-list').kids), ['a,b', 'a']);
  });

  test('nest inside nest inside push', () => {
    const r = draw('add-item a push [group-plain [add-item b group-plain [add-item c show-list] show-list] show-list] show-list');
    assert.equal(r.error, null);
    assert.deepEqual(texts(r.kids), ['a,b,c', 'a,b', 'a', 'a']);
  });

  test('an empty block in a nest draws nothing and is no error', () => {
    const r = draw('group-with n [] box 0x0 1x1');
    assert.equal(r.error, null);
    assert.equal(all(r.kids).filter(e => e.tag === 'rect').length, 1);
  });
});

describe('the shade hook', () => {
  test('applies to every shape and text, with the state in force', () => {
    const r = draw('box 0x0 1x1 mark-shade q box 0x0 2x2 circle 1x1 1 text 0x0 "hi" line 0x0 1x1 star 5x5 2 closed-shape');
    assert.equal(r.error, null);
    const [first, ...rest] = r.kids;
    assert.equal(first!.attrs['data-t'], undefined);
    assert.deepEqual(rest.map(e => e.tag), ['rect', 'circle', 'text', 'polyline', 'polygon', 'polygon']);
    for (const e of rest) assert.equal(e.attrs['data-t'], 'q', e.tag);
  });

  test('inside push and nest, then back to what was in force', () => {
    const r = draw('push [mark-shade p box 0x0 1x1] group-with n [circle 1x1 1 group-with m [text 0x0 "x"]] box 0x0 2x2');
    assert.equal(r.error, null);
    const shapes = all(r.kids).filter(e => ['rect', 'circle', 'text'].includes(e.tag));
    assert.deepEqual(shapes.map(e => `${e.tag}:${e.attrs['data-t'] ?? '-'}`), ['rect:p', 'circle:n', 'text:m', 'rect:-']);
  });

  test('at.shade applies it to an element that is not a shape', () => {
    const r = draw('not-shape mark-shade z not-shape');
    assert.deepEqual(r.kids.map(e => e.attrs['data-t']), [undefined, 'z']);
    assert.equal(r.kids[1]!.attrs['href'], '#x');
  });
});

describe('the stroke hook', () => {
  test("gets each shape's pen, corners and width, and gives the pen to draw with", () => {
    strokes.length = 0;
    const r = draw('pen maroon line-width 3 box 0x0 10x20 line 0x0 5x5 9x1 pen red circle 1x1 1');
    assert.equal(r.error, null);
    assert.deepEqual(r.kids.map(e => e.attrs['stroke']), ['var(--tb-c-teal)', 'var(--tb-c-teal)', 'var(--tb-c-red)']);
    assert.equal(strokes.length, 2);
    assert.equal(strokes[0].width, 3);
    assert.ok(hasPoint(strokes[0].points, 0, 0) && hasPoint(strokes[0].points, 10, 20), JSON.stringify(strokes[0].points));
    for (const [x, y] of [[0, 0], [5, 5], [9, 1]]) assert.ok(hasPoint(strokes[1].points, x!, y!), JSON.stringify(strokes[1].points));
    assert.ok(strokes[0].kit.store instanceof Map);
  });

  test("an add-on command's at.paint goes through it too, with the corners it gives", () => {
    strokes.length = 0;
    const r = draw('pen maroon closed-shape');
    assert.equal(r.kids[0]!.attrs['stroke'], 'var(--tb-c-teal)');
    assert.deepEqual(strokes[0].points, [[0, 0], [4, 0], [4, 4]]);
  });

  test('hooks of two add-ons run in the order they were registered; the first pen given wins', () => {
    record().calls.length = 0;
    assert.equal(draw('pen navy box 0x0 1x1').kids[0]!.attrs['stroke'], 'var(--from-b)');
    assert.deepEqual(record().calls, ['a', 'b']);
    record().calls.length = 0;
    assert.equal(draw('pen olive box 0x0 1x1').kids[0]!.attrs['stroke'], 'var(--from-a)');
    assert.equal(record().calls[0], 'a');
  });
});

describe('pen kinds', () => {
  test('a pen kind word after pen or fill-pen gives the paint its read gives', () => {
    const r = draw('pen dots red fill-pen dotted blue box 0x0 4x4', undefined, 'cv5');
    assert.equal(r.error, null);
    const patterns = all(r.kids).filter(e => e.tag === 'pattern');
    assert.deepEqual(patterns.map(e => e.attrs['data-color']), ['var(--tb-c-red)', 'var(--tb-c-blue)']);
    const rect = r.kids.find(e => e.tag === 'rect')!;
    assert.equal(rect.attrs['stroke'], `url(#${patterns[0]!.attrs['id']})`);
    assert.equal(rect.attrs['fill'], `url(#${patterns[1]!.attrs['id']})`);
    assert.ok(String(patterns[0]!.attrs['id']).startsWith('cv5-'));
  });

  test('a DrawError from its read stops the drawing', () => {
    const r = draw('box 0x0 1x1 pen dots 3 box 0x0 2x2');
    assert.equal(r.error, 'draw: dots takes a color');
    assert.equal(r.kids.filter(e => e.tag === 'rect').length, 1);
    assert.equal(draw('fill-pen dots').error, 'draw: dots takes a color');
  });

  test('a word no pen kind claims is no color, and the error ends with what the pen kinds say', () => {
    for (const cmd of ['pen', 'fill-pen']) {
      const e = draw(`${cmd} splat box 0x0 1x1`).error!;
      assert.match(e, new RegExp(`^draw: splat is not a color; ${cmd} takes a role \\(.*\\), a color \\(.*\\), off, or a pattern: dots$`));
      assert.match(draw(`${cmd} linear red blue`).error!, /^draw: linear is not a color; .*or a pattern: dots$/);
    }
  });

  test('colors and off still work with a pen kind registered', () => {
    const r = draw('pen red fill-pen off box 0x0 1x1 pen off fill-pen blue 50% circle 1x1 1');
    assert.equal(r.error, null);
    assert.equal(r.kids[0]!.attrs['stroke'], 'var(--tb-c-red)');
    assert.equal(r.kids[0]!.attrs['fill'], 'none');
    assert.equal(r.kids[1]!.attrs['stroke'], 'none');
    assert.equal(r.kids[1]!.attrs['fill'], 'color-mix(in oklch, var(--tb-c-blue) 50%, transparent)');
  });
});
