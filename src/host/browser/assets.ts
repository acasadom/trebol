// Pictures, sounds, videos and backdrops are loaded by the browser, not by `fetch`. A host that answers the
// page's requests itself (an app in a desktop window whose server lives in the same process) cannot see them,
// so every address given to such an element goes through one hook first: `globalThis.__trebol_asset(url)`,
// which gives the address to use, or a promise of it. With no hook the address is used as it is.

type Hook = (url: string) => string | Promise<string>;

const hook = (): Hook | undefined => (globalThis as { __trebol_asset?: Hook }).__trebol_asset;

/** What the element was last given, kept on it (the address, for `assetOf` and to skip a repeat). */
const mark = (what: string): string => `data-tb-asset-${what}`;

/** The number of the latest request of each element and attribute. An answer is used only if its number is
 * still the latest: the address cannot tell, because with A, then B, then A again, B's answer may come last. */
const latest = new WeakMap<Element, Map<string, number>>();
let counter = 0;
const begin = (el: Element, what: string): number => {
  let m = latest.get(el);
  if (m === undefined) { m = new Map(); latest.set(el, m); }
  const id = ++counter;
  m.set(what, id);
  return id;
};
const current = (el: Element, what: string, id: number): boolean => latest.get(el)?.get(what) === id;

/** What each hook has answered, or is answering, per address: an element made again (a canvas drawn anew, a
 * table's rows) gets the address at once, with no blank while it waits and no second request. A request that
 * fails is forgotten, so the next one asks again. */
const answers = new WeakMap<Hook, Map<string, string | Promise<string>>>();

function ask(h: Hook, url: string): string | Promise<string> {
  let known = answers.get(h);
  if (known === undefined) { known = new Map(); answers.set(h, known); }
  const had = known.get(url);
  if (had !== undefined) return had;
  const got = h(url);
  if (typeof got === 'string') { known.set(url, got); return got; }
  const wait = Promise.resolve(got).then(real => { known.set(url, real); return real; }, (e: unknown) => {
    known.delete(url);
    throw e;
  });
  known.set(url, wait);
  return wait;
}

function resolve(url: string, use: (real: string) => void, valid: () => boolean): void {
  const h = url === '' ? undefined : hook();
  if (h === undefined) { use(url); return; }
  let got: string | Promise<string>;
  try { got = ask(h, url); } catch { use(url); return; }
  if (typeof got === 'string') { use(got); return; }
  got.then(real => { if (valid()) use(real); }, () => { if (valid()) use(url); });
}

/** Gives an element's attribute (src, poster) the address; does nothing when it already has it. */
export function setAsset(el: Element, attr: string, url: string): void {
  const key = mark(attr);
  if (el.getAttribute(key) === url) return;
  el.setAttribute(key, url);
  const id = begin(el, attr);
  resolve(url, real => el.setAttribute(attr, real), () => current(el, attr, id));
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
  const id = begin(el, 'bg');
  if (want === '') { el.style.backgroundImage = ''; return; }
  resolve(want, real => { el.style.backgroundImage = `url(${JSON.stringify(real)})`; }, () => current(el, 'bg', id));
}
