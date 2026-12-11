// Pictures, sounds, videos and backdrops are loaded by the browser, not by `fetch`. A host that answers the
// page's requests itself (an app in a desktop window whose server lives in the same process) cannot see them,
// so every address given to such an element goes through one hook first: `globalThis.__trebol_asset(url)`,
// which gives the address to use, or a promise of it. With no hook the address is used as it is.

type Hook = (url: string) => string | Promise<string>;

const hook = (): Hook | undefined => (globalThis as { __trebol_asset?: Hook }).__trebol_asset;

/** What the element was last given, kept on it; an answer that comes late for an older address is dropped. */
const mark = (what: string): string => `data-tb-asset-${what}`;

function resolve(url: string, use: (real: string) => void, stale: () => boolean): void {
  const h = url === '' ? undefined : hook();
  if (h === undefined) { use(url); return; }
  let got: string | Promise<string>;
  try { got = h(url); } catch { use(url); return; }
  if (typeof got === 'string') { use(got); return; }
  got.then(real => { if (!stale()) use(real); }, () => { if (!stale()) use(url); });
}

/** Gives an element's attribute (src, poster) the address; does nothing when it already has it. */
export function setAsset(el: Element, attr: string, url: string): void {
  const key = mark(attr);
  if (el.getAttribute(key) === url) return;
  el.setAttribute(key, url);
  resolve(url, real => el.setAttribute(attr, real), () => el.getAttribute(key) !== url);
}

/** The address an element was given by setAsset, before the hook changed it. */
export function assetOf(el: Element, attr: string): string {
  return el.getAttribute(mark(attr)) ?? el.getAttribute(attr) ?? '';
}

/** Paints a background picture; no address clears it. */
export function setBackdrop(el: HTMLElement, url: string | null): void {
  const want = url ?? '';
  const key = mark('bg');
  if ((el.getAttribute(key) ?? '') === want) return;
  el.setAttribute(key, want);
  if (want === '') { el.style.backgroundImage = ''; return; }
  resolve(want, real => { el.style.backgroundImage = `url(${JSON.stringify(real)})`; }, () => el.getAttribute(key) !== want);
}
