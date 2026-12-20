// A host's __trebol_asset may answer later and in any order. An answer counts only for the latest address an
// element was given: with A, then B, then A again, the first answer for A must not win over the last request.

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

test('A, B, A answered out of order: the first answer for A is dropped', async () => {
  const pending = manual();
  const el = new Fake();
  setAsset(el as unknown as Element, 'src', 'a');
  setAsset(el as unknown as Element, 'src', 'b');
  setAsset(el as unknown as Element, 'src', 'a');
  assert.deepEqual(pending.map(p => p.url), ['a', 'b', 'a']);
  pending[2]!.ok('blob:a-new');
  await tick();
  pending[0]!.ok('blob:a-old');
  pending[1]!.ok('blob:b');
  await tick();
  assert.equal(el.getAttribute('src'), 'blob:a-new');
  assert.equal(assetOf(el as unknown as Element, 'src'), 'a');
});

test('a failed old request does not replace the current address either', async () => {
  const pending = manual();
  const el = new Fake();
  setAsset(el as unknown as Element, 'src', 'a');
  setAsset(el as unknown as Element, 'src', 'b');
  setAsset(el as unknown as Element, 'src', 'a');
  pending[2]!.ok('blob:a-new');
  await tick();
  pending[0]!.fail();
  await tick();
  assert.equal(el.getAttribute('src'), 'blob:a-new');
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

test('backdrop A, B, A out of order; clearing drops an answer that is still on its way', async () => {
  const pending = manual();
  const el = new Fake();
  const e = el as unknown as HTMLElement;
  setBackdrop(e, 'a');
  setBackdrop(e, 'b');
  setBackdrop(e, 'a');
  pending[2]!.ok('blob:a-new');
  await tick();
  pending[0]!.ok('blob:a-old');
  await tick();
  assert.ok(el.style.backgroundImage.includes('a-new'), el.style.backgroundImage);
  setBackdrop(e, 'c');
  setBackdrop(e, null);
  pending[3]!.ok('blob:c');
  await tick();
  assert.equal(el.style.backgroundImage, '');
});

test('an empty address asks the hook for nothing', () => {
  const pending = manual();
  const el = new Fake();
  setAsset(el as unknown as Element, 'src', '');
  assert.equal(pending.length, 0);
});
