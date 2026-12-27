// Paint (gradient pens, shadow, clip, image), the add-on of addons/paint installed into the host: drawings and errors
// are exactly what they were when paint was part of the dialect, and paint works next to other add-ons.

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { load } from '../src/core/index.ts';
import { startHost, runSource } from '../src/host/index.ts';
import { drawSvg, type El } from '../src/host/draw.ts';
import './paint.ts';

const draw = (src: string) => drawSvg(load(`[${src}]`).s.data[0]!, { x: 1, y: 1 }, 'cv');

/** The elements as compact text: tag[attr=value ...]{kids} "text". */
function show(els: El[]): string {
  return els.map(e => {
    const a = Object.entries(e.attrs).map(([k, v]) => `${k}=${v}`).join(' ');
    const kids = e.kids.length > 0 ? `{${show(e.kids)}}` : '';
    return `${e.tag}[${a}]${kids}${e.text !== undefined ? ` "${e.text}"` : ''}`;
  }).join(' ');
}
function all(els: El[]): El[] {
  const out: El[] = [];
  const walk = (es: El[]): void => { for (const e of es) { out.push(e); walk(e.kids); } };
  walk(els);
  return out;
}

const line = 'stroke-width=1 stroke-linecap=butt stroke-linejoin=miter';
const redBlue = 'stop[offset=0 stop-color=var(--tb-c-red) stop-opacity=1] stop[offset=1 stop-color=var(--tb-c-blue) stop-opacity=1]';
const roles = 'a role (primary accent danger success warning muted text border border-strong surface raised bg), '
  + 'a color (red maroon orange brown gold yellow olive green teal aqua cyan sky blue navy violet purple magenta pink silver gray black white)';

describe('paint installed as an add-on draws as when it was part of the dialect', () => {
  test('linear and radial gradients', () => {
    assert.equal(show(draw('fill-pen linear red blue box 0x0 10x10 fill-pen radial red blue circle 5x5 5').kids),
      `defs[]{linearGradient[id=cv-1]{${redBlue}} radialGradient[id=cv-2]{${redBlue}}} `
      + `rect[x=0 y=0 width=10 height=10 fill=url(#cv-1) stroke=var(--tb-text) ${line}] `
      + `circle[cx=5 cy=5 r=5 fill=url(#cv-2) stroke=var(--tb-text) ${line}]`);
    assert.equal(show(draw('pen radial white sky 50x50 40 circle 50x50 40').kids),
      'defs[]{radialGradient[id=cv-1 gradientUnits=userSpaceOnUse cx=50 cy=50 r=40]{stop[offset=0 stop-color=var(--tb-c-white) stop-opacity=1] '
      + 'stop[offset=1 stop-color=var(--tb-c-sky) stop-opacity=1]}} '
      + `circle[cx=50 cy=50 r=40 fill=none stroke=url(#cv-1) ${line}]`);
    assert.equal(show(draw('fill-pen linear red 50% 0.2 blue 0.8 0x0 10x0 reflect box 0x0 10x10').kids),
      'defs[]{linearGradient[id=cv-1 gradientUnits=userSpaceOnUse x1=0 y1=0 x2=10 y2=0 spreadMethod=reflect]{'
      + 'stop[offset=0.2 stop-color=var(--tb-c-red) stop-opacity=0.5] stop[offset=0.8 stop-color=var(--tb-c-blue) stop-opacity=1]}} '
      + `rect[x=0 y=0 width=10 height=10 fill=url(#cv-1) stroke=var(--tb-text) ${line}]`);
  });

  test('a pen gradient on a flat line', () => {
    assert.equal(show(draw('pen linear red blue line 0x0 10x0').kids),
      `defs[]{linearGradient[id=cv-1]{${redBlue}} linearGradient[id=cv-2 gradientUnits=userSpaceOnUse x1=0 y1=-0.5 x2=10 y2=-0.5]{${redBlue}}} `
      + `polyline[points=0,0 10,0 fill=none stroke=url(#cv-2) ${line}]`);
  });

  test('shadow', () => {
    assert.equal(show(draw('shadow 0x4 8 0 black 20% box 0x0 10x10').kids),
      'defs[]{filter[id=cv-1 filterUnits=userSpaceOnUse x=-100% y=-100% width=300% height=300%]{'
      + 'feMorphology[in=SourceAlpha operator=dilate radius=0 result=m1] feGaussianBlur[in=m1 stdDeviation=4.26 result=b1] '
      + 'feOffset[in=b1 dx=0 dy=4 result=o1] feFlood[flood-color=var(--tb-c-black) flood-opacity=0.2 result=c1] '
      + 'feComposite[in=c1 in2=o1 operator=in result=s1] feMerge[]{feMergeNode[in=s1] feMergeNode[in=SourceGraphic]}}} '
      + `rect[x=0 y=0 width=10 height=10 fill=none stroke=var(--tb-text) ${line} filter=url(#cv-1)]`);
    const text = draw('shadow 2x2 4 1 navy inset shadow 0x1 text 0x0 "a"');
    assert.equal(text.error, null);
    assert.match(show(text.kids), /^defs\[\]\{filter\[id=cv-1 .*feMerge\[\]\{feMergeNode\[in=s2\] feMergeNode\[in=SourceGraphic\] feMergeNode\[in=s1\]\}\}\} text\[.* filter=url\(#cv-1\)\] "a"$/);
  });

  test('clip', () => {
    assert.equal(show(draw('clip 0x0 10x10 [box 0x0 20x20] box 0x0 5x5').kids),
      'defs[]{clipPath[id=cv-1]{path[d=M0,0 L10,0 L10,10 L0,10 Z]}} '
      + `g[]{rect[x=0 y=0 width=20 height=20 fill=none stroke=var(--tb-text) ${line} clip-path=url(#cv-1)]} `
      + `rect[x=0 y=0 width=5 height=5 fill=none stroke=var(--tb-text) ${line}]`);
    assert.equal(show(draw('clip 0x0 10x10 intersect box 0x0 5x5').kids),
      'defs[]{clipPath[id=cv-1]{path[d=M0,0 L10,0 L10,10 L0,10 Z]}} '
      + `rect[x=0 y=0 width=5 height=5 fill=none stroke=var(--tb-text) ${line} clip-path=url(#cv-1)]`);
  });

  test('image', () => {
    assert.equal(show(draw('image %a.png 0x0 10x10 50%').kids),
      'image[href=a.png x=0 y=0 width=10 height=10 preserveAspectRatio=none opacity=0.5]');
    assert.equal(show(draw('image %a.png 0x0 60x80 crop 10x20 30x40').kids),
      'svg[x=0 y=0 width=60 height=80 viewBox=10 20 30 40 preserveAspectRatio=none overflow=hidden]{image[href=a.png]}');
  });

  test('the errors are the same, word for word', () => {
    const errors: Record<string, string> = {
      'pen splat': `draw: splat is not a color; pen takes ${roles}, off, or a gradient: linear or radial`,
      'fill-pen splat': `draw: splat is not a color; fill-pen takes ${roles}, off, or a gradient: linear or radial`,
      'pen 255.0.0': `draw: pen takes ${roles}, off, or a gradient: linear or radial`,
      'fill-pen': `draw: fill-pen takes ${roles}, off, or a gradient: linear or radial`,
      'fill-pen linear red box 0x0 1x1': 'draw: a gradient takes two colors or more: linear color [offset] color [offset] ... [start end] [pad | repeat | reflect]',
      'fill-pen radial red blue 0x0 box 0x0 1x1': 'draw: a gradient is written radial color [offset] color [offset] ... [center radius [focal]] [pad | repeat | reflect]',
      'fill-pen diamond red blue box 0x0 1x1': 'draw: SVG has no diamond gradient; use linear or radial',
      'shadow box 0x0 1x1': 'draw: shadow is written shadow offset [blur] [spread] [color [percent]] [inset], or shadow off',
      'clip 0x0': 'draw: clip is written clip top-left bottom-right [replace | intersect | union | xor | exclude] [commands]',
      'clip [circle 5x5 5]': 'draw: clip takes two corners of a box: there are no shapes to clip to yet; clip is written clip top-left bottom-right [replace | intersect | union | xor | exclude] [commands]',
      'image "a.png"': 'draw: image is written image file | url | word [top-left [bottom-right]] [crop offset size] [percent]',
      'image %a.png crop 0x0 0x10': 'draw: image crop takes a size bigger than 0x0: crop offset size',
      'splat 1': 'draw: unknown command splat',
    };
    for (const [src, error] of Object.entries(errors)) assert.equal(draw(src).error, error, src);
  });
});

describe('paint next to another add-on', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let h: any;
  before(async () => {
    const fixtures = join(import.meta.dirname, 'fixtures');
    const host = startHost({
      onError: () => {},
      loader: { base: pathToFileURL(fixtures + '/').href, read: href => readFile(fileURLToPath(href), 'utf8') },
    });
    await runSource(host, 'import %addons/probe.js', 'x.trb');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    h = (globalThis as any).__trebolAddonSpec.host;
    h.draw.extend({
      name: 'spec',
      commands: {
        'use-id': {
          form: 'use-id',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          read(at: any) {
            const id = `${at.kit.ids}-${++at.kit.count}`;
            at.kit.defs.push(h.draw.svgEl('pattern', { id }));
            at.into.push(h.draw.svgEl('rect', { fill: `url(#${id})` }));
            return at.i;
          },
        },
        'mark-shade': {
          form: 'mark-shade word',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          read(at: any) { at.st.ext['t.shade'] = h.core.word(at.d[at.i]); return at.i + 1; },
        },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      shade(attrs: any, st: any) { if (st.ext['t.shade'] != null) attrs['data-t'] = st.ext['t.shade']; },
    });
  });

  test('ids of paint and of the add-on never repeat in one drawing', () => {
    const r = draw('fill-pen linear red blue box 0x0 1x1 use-id shadow 0x1 box 0x0 1x1 use-id clip 0x0 1x1 box 0x0 1x1');
    assert.equal(r.error, null);
    const ids = all(r.kids).map(e => e.attrs['id']).filter(id => id !== undefined).map(String);
    assert.equal(ids.length, 5);
    assert.equal(new Set(ids).size, 5);
  });

  test('isCommand sees the paint commands', () => {
    for (const w of ['shadow', 'clip', 'image', 'use-id', 'box']) assert.equal(h.draw.isCommand(w), true, w);
    for (const w of ['linear', 'radial']) assert.equal(h.draw.isCommand(w), false, w);
  });

  test('a shade hook reaches pictures too, and the drawing is otherwise what paint draws', () => {
    const r = draw('mark-shade q image %a.png 0x0 10x10 box 0x0 1x1');
    assert.equal(r.error, null);
    assert.deepEqual(all(r.kids).filter(e => e.tag === 'image' || e.tag === 'rect').map(e => e.attrs['data-t']), ['q', 'q']);
    assert.equal(r.kids[0]!.attrs['href'], 'a.png');
  });

  test('with an add-on whose hooks do nothing here, paint still draws the same', () => {
    assert.equal(draw('fill-pen linear red blue box 0x0 10x10').kids[0]!.tag, 'defs');
    assert.equal(draw('shadow 0x4 8 0 black 20% box 0x0 10x10').kids[1]!.attrs['filter'], 'url(#cv-1)');
  });
});
