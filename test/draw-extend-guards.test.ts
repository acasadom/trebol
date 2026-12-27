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
