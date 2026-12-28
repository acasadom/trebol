// Paint for the draw dialect, as an add-on: gradient pens, shadows, clips and pictures. Everything it needs from
// Trebol comes through host (docs/guides/addons.md).
//
// Its state in force, in the drawing's ext slots: `paint.shadows` (the shadows shapes cast), `paint.cast` (which
// shadow command they come from, numbered in the order the block runs it, so shapes under the same shadow command
// and transform share a filter, and two drawings of the same shape make the same filters whatever their shadows
// say), and `paint.clip` (the part of the canvas shapes show in).

import type { Host } from '../../../src/host/addons.ts';
import type { ExtState } from '../../../src/host/draw-ext.ts';
import { useHost } from './paint-host.ts';
import { readGradient, penOnLine, readShadow, shadowFilter, SHADOW_FORM, GRADIENT_FORMS, type Shadow } from './draw-paint.ts';
import { readClip, clipAttr, CLIP_FORM, type Region } from './draw-clip.ts';
import { readImage, IMAGE_FORM } from './draw-image.ts';

const shadows = (st: ExtState): Shadow[] => (st.ext['paint.shadows'] as Shadow[] | undefined) ?? [];
const clip = (st: ExtState): Region | null => (st.ext['paint.clip'] as Region | undefined) ?? null;

export function install(h: Host): void {
  if (h?.version !== 1) throw new Error(`trebol-paint needs version 1 of the add-on host, and this Trebol gives ${String(h?.version)}`);
  useHost(h);
  h.draw.extend({
    name: 'paint',
    pens: [{
      names: ['linear', 'radial', 'diamond'],
      form: `${Object.keys(GRADIENT_FORMS).join(' | ')} color color ...`,
      says: 'a gradient: linear or radial',
      read: readGradient,
    }],
    // a gradient across the shape's box gets a copy laid across this shape; any other pen is left as it is
    stroke: (pen, ps, width, kit) => {
      const p = penOnLine(pen, ps, width, kit);
      return p === pen ? undefined : p;
    },
    shade: (a, st, kit) => {
      const sh = shadows(st);
      if (sh.length > 0) a['filter'] = shadowFilter(sh, st.m, `${st.ext['paint.cast'] as number} ${st.space}`, kit);
      const c = clip(st);
      if (c !== null) {
        const [k, v] = clipAttr(c, st.m, st.space, kit);
        a[k] = v;
      }
    },
    commands: {
      shadow: {
        form: SHADOW_FORM,
        read: at => {
          const r = readShadow(at.d, at.i);
          at.st.ext['paint.shadows'] = r.shadow === null ? [] : [...shadows(at.st), r.shadow];
          at.st.ext['paint.cast'] = at.mark();
          return r.i;
        },
      },
      clip: {
        form: CLIP_FORM,
        read: at => {
          const r = readClip(at.d, at.i, at.spread, clip(at.st), at.st.m, at.mark());
          // with commands, only they are clipped, as a push: what they set ends with them
          if (r.block === null) at.st.ext['paint.clip'] = r.region;
          else at.nest(r.block as never, { ...at.st.ext, 'paint.clip': r.region });
          return r.i;
        },
      },
      image: {
        form: IMAGE_FORM,
        read: at => {
          const r = readImage(at.d, at.i, at.spread, at.shade);
          at.into.push(r.el);
          return r.i;
        },
      },
    },
  });
}
