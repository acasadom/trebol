// A JavaScript module for the callback tests: functions that take Trebol functions.

export async function twice(f, x) { return [await f(x), await f(x + 1)]; }

export async function tryIt(f) {
  try {
    return await f();
  } catch (e) {
    return `caught: ${e.message}`;
  }
}

export async function withArgs(f) { return f(1, 2, 3); }

let saved = null;
export function keep(f) { saved = f; }
export function fire(x) { return saved(x); }

export function later(f, x) { setTimeout(() => f(x), 0); }

export function kind(x) { return typeof x; }

export function laterThen(f, x) { setTimeout(() => { f(x).then(v => v); }, 0); }
export function laterThenCatch(f, x) { setTimeout(() => { f(x).then(v => v, () => {}); }, 0); }
export function laterCatch(f, x) { setTimeout(() => { f(x).catch(() => {}); }, 0); }
export function laterThenOkCatch(f, x) { setTimeout(() => { f(x).then(v => v).catch(() => {}); }, 0); }

export function same(x) { return x; }
export async function back(f, x) { return f(x); }
