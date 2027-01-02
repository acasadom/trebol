// Add-ons: JavaScript modules that teach Trebol something new. A module that exports `install` gets it called
// once, by the first import of it, with `host`: what an add-on may use and extend, versioned so an add-on can
// tell what it gets. The contract is docs/guides/addons.md.

import { K, I64, spell, getWord, type Cell, type WordCell } from '../core/index.ts';
import { address } from './address.ts';
import { svgEl, bounded, drawColor, seeThrough, DrawError, isCommand, extendDraw } from './draw.ts';
import { times, inverse, translated, rotated, scaled, IDENTITY } from './draw-matrix.ts';

const word = (c: Cell | undefined): string | null =>
  c !== undefined && (c.t === K.Word || c.t === K.LitWord) ? spell((c as WordCell).sym).toLowerCase() : null;
const number = (c: Cell | undefined): number | null =>
  c === undefined ? null : c.t === K.Integer ? bounded(I64.toNumber(c.v)) : c.t === K.Decimal ? bounded(c.v) : null;

export const host = {
  version: 1,
  core: { K, spell, word, number, getWord },
  address: (c: Cell): string | null => (c.t === K.File || c.t === K.Url ? address(c) : null),
  draw: {
    extend: extendDraw, svgEl, bounded, color: drawColor, seeThrough, isCommand, DrawError,
    matrix: { IDENTITY, times, inverse, translated, rotated, scaled },
  },
};

export type Host = typeof host;

const installed = new WeakMap<object, Promise<void>>();

/**
 * Runs a loaded module's install(host), once per module however many imports reach it, and waits for it.
 * Rejects with the message to give the import when it fails.
 */
export function installAddOn(ns: Record<string, unknown>): Promise<void> {
  const install = ns['install'];
  if (typeof install !== 'function') return Promise.resolve();
  let done = installed.get(ns);
  if (done === undefined) {
    done = (async () => {
      try {
        await (install as (h: Host) => unknown)(host);
      } catch (e) {
        throw new Error(`install: ${(e as Error)?.message ?? String(e)}`);
      }
    })();
    installed.set(ns, done);
  }
  return done;
}
