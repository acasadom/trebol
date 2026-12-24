// The address the browser is given for a picture, a video or a sound. A url! is an address as written; a file!
// is a name, so each part of its path is escaped: `%photos/a#1.png` asks for the file `a#1.png`, not for `a`
// with `#1.png` after it, and `%"50%.png"` for `50%.png`. A string is taken as an address already.

import { K, form, type Cell } from '../core/index.ts';

/** The address of a file, url or string; null for none. */
export function address(c: Cell): string | null {
  if (c.t === K.None) return null;
  if (c.t !== K.File) return form(c);
  return form(c).split('/').map(encodeURIComponent).join('/');
}
