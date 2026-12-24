// A host's __trebol_asset may answer later and in any order. An answer counts only for the latest address an
// element was given: with A, then B, then A again, a late answer for B must not win over the A given last.
// Each address is asked once per hook; what it answered is kept, and a failure is forgotten.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { assetOf, setAsset, setBackdrop } from '../src/host/browser/assets.ts';

class Fake {
  attrs = new Map<string, string>();
  style = { backgroundImage: '' };
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
}
const g = globalThis as { __trebol_asset?: (u: string) => string | Promise<string> };
afterEach(() => { delete g.__trebol_asset; });

/** A hook whose answers are released by hand, in any order: pending[n] is the n-th request. */
const manual = () => {
  const pending: { url: string; ok: (v: string) => void; fail: () => void }[] = [];
  g.__trebol_asset = url => new Promise<string>((ok, fail) => { pending.push({ url, ok, fail: () => fail(new Error('x')) }); });
  return pending;
};
const tick = () => new Promise(r => setTimeout(r, 0));

test('A, B, A: A is asked once, and B answered late does not win over the A given last', async () => {
  const pending = manual();
  const el = new Fake();
  setAsset(el as unknown as Element, 'src', 'a');
  setAsset(el as unknown as Element, 'src', 'b');
  setAsset(el as unknown as Element, 'src', 'a');
  assert.deepEqual(pending.map(p => p.url), ['a', 'b']);
  pending[0]!.ok('blob:a');
  await tick();
  pending[1]!.ok('blob:b');
  await tick();
  assert.equal(el.getAttribute('src'), 'blob:a');
  assert.equal(assetOf(el as unknown as Element, 'src'), 'a');
});

test('a failed request for an address no longer given does not replace the current one', async () => {
  const pending = manual();
  const el = new Fake();
  setAsset(el as unknown as Element, 'src', 'a');
  setAsset(el as unknown as Element, 'src', 'b');
  setAsset(el as unknown as Element, 'src', 'a');
  pending[0]!.ok('blob:a');
  await tick();
  pending[1]!.fail();
  await tick();
  assert.equal(el.getAttribute('src'), 'blob:a');
});

test('an element made again gets an address already answered at once, with no new request', async () => {
  const pending = manual();
  setAsset(new Fake() as unknown as Element, 'src', 'a');
  pending[0]!.ok('blob:a');
  await tick();
  const again = new Fake();
  setAsset(again as unknown as Element, 'src', 'a');
  assert.equal(again.getAttribute('src'), 'blob:a');
  assert.equal(pending.length, 1);
});

test('two elements given the same address while it is asked share the one request', async () => {
  const pending = manual();
  const x = new Fake();
  const y = new Fake();
  setAsset(x as unknown as Element, 'src', 'a');
  setAsset(y as unknown as Element, 'src', 'a');
  assert.equal(pending.length, 1);
  pending[0]!.ok('blob:a');
  await tick();
  assert.equal(x.getAttribute('src'), 'blob:a');
  assert.equal(y.getAttribute('src'), 'blob:a');
});

test('a request that failed is forgotten: the next element asks again', async () => {
  const pending = manual();
  const x = new Fake();
  setAsset(x as unknown as Element, 'src', 'a');
  pending[0]!.fail();
  await tick();
  assert.equal(x.getAttribute('src'), 'a');
  const y = new Fake();
  setAsset(y as unknown as Element, 'src', 'a');
  assert.equal(pending.length, 2);
  pending[1]!.ok('blob:a');
  await tick();
  assert.equal(y.getAttribute('src'), 'blob:a');
});

test('the same address again makes no new request', () => {
  const pending = manual();
  const el = new Fake();
  setAsset(el as unknown as Element, 'src', 'a');
  setAsset(el as unknown as Element, 'src', 'a');
  assert.equal(pending.length, 1);
});

test('attributes of one element are independent', async () => {
  const pending = manual();
  const el = new Fake();
  setAsset(el as unknown as Element, 'src', 'a');
  setAsset(el as unknown as Element, 'poster', 'p');
  pending[1]!.ok('blob:p');
  pending[0]!.ok('blob:a');
  await tick();
  assert.equal(el.getAttribute('src'), 'blob:a');
  assert.equal(el.getAttribute('poster'), 'blob:p');
});

test('backdrop A, B, A: B answered late does not win; clearing drops an answer that is still on its way', async () => {
  const pending = manual();
  const el = new Fake();
  const e = el as unknown as HTMLElement;
  setBackdrop(e, 'a');
  setBackdrop(e, 'b');
  setBackdrop(e, 'a');
  assert.deepEqual(pending.map(p => p.url), ['a', 'b']);
  pending[0]!.ok('blob:a');
  await tick();
  pending[1]!.ok('blob:b');
  await tick();
  assert.ok(el.style.backgroundImage.includes('blob:a'), el.style.backgroundImage);
  setBackdrop(e, 'c');
  setBackdrop(e, null);
  pending[2]!.ok('blob:c');
  await tick();
  assert.equal(el.style.backgroundImage, '');
});

test('an empty address asks the hook for nothing', () => {
  const pending = manual();
  const el = new Fake();
  setAsset(el as unknown as Element, 'src', '');
  assert.equal(pending.length, 0);
});
