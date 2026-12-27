// The host paint is installed into: what it reads blocks and draws with, set once by install (paint-install.ts).
// Paint reaches Trebol only through it, so it can live in a package of its own.

import type { Host } from '../../../src/host/addons.ts';

export let host: Host = undefined as unknown as Host;

export function useHost(h: Host): void {
  host = h;
}
