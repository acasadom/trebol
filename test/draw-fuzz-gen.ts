// Random draw blocks for the draw fuzz (test/draw-fuzz.test.ts). A block is written from two random streams:
// one picks its commands and the kind of every value (its shape), the other the values. Two blocks of one shape
// stream and two value streams are alike, so one moves into the other. An image is never a word set to a file:
// a word in a loaded block is set to nothing (test/draw-image-spec.test.ts draws those).

import { DRAW_COLORS, DRAW_ROLES } from '../src/host/draw.ts';

export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COLORS = [...DRAW_ROLES, ...Object.keys(DRAW_COLORS)];

/** Writes draw blocks: `shape` picks the commands, `value` the numbers, colors and texts. */
export class Writer {
  private s: () => number;
  private v: () => number;
  constructor(shape: () => number, value: () => number) {
    this.s = shape;
    this.v = value;
  }

  private int(n: number): number { return Math.floor(this.s() * n); }
  private chance(p: number): boolean { return this.s() < p; }
  private pickS<T>(xs: readonly T[]): T { return xs[this.int(xs.length)]!; }
  private pickV<T>(xs: readonly T[]): T { return xs[Math.floor(this.v() * xs.length)]!; }

  /** A number as Trebol writes it: mostly small, some zero, negative, tiny or huge. */
  private num(min = -Infinity): string {
    const r = this.v();
    let n: number;
    if (r < 0.02) return this.pickV(min >= 0 ? ['1e15', '1e19', '1e309'] : ['1e15', '1e19', '-1e300', '1e309', '-1e309']);
    if (r < 0.08) n = 0;
    else if (r < 0.12) n = this.pickV([1e-7, 0.004, 0.006, 1e6, 1e12, 123456.789]);
    else if (r < 0.6) n = Math.round(this.v() * 200 - 50);
    else n = Math.round((this.v() * 200 - 50) * 100) / 100;
    if (this.v() < 0.1) n = -n;
    n = Math.max(min, n);
    return Number.isInteger(n) && Math.abs(n) < 1e15 ? String(n) : String(n).replace('e+', 'e');
  }

  private pair(min = -Infinity): string {
    return `${this.num(min)}x${this.num(min)}`;
  }

  private percent(): string {
    return `${Math.round(this.v() * 100)}%`;
  }

  private color(): string {
    return this.v() < 0.05 ? this.pickV(['off', 'none', 'transparent']) : this.pickV(COLORS);
  }

  private str(): string {
    return this.pickV(['""', '"a"', '"Hello"', '"x < y & z"', '"ñ 🌱"', '"^"q^""', '{a [b] c}']);
  }

  private gradient(): string {
    const kind = this.pickS(['linear', 'radial']);
    const parts = [kind];
    const stops = 2 + this.int(3);
    for (let k = 0; k < stops; k++) {
      parts.push(this.v() < 0.05 ? 'off' : this.pickV(COLORS));
      if (this.chance(0.2)) parts.push(this.percent());
      if (this.chance(0.3)) parts.push(this.v() < 0.1 ? this.num() : String(Math.round(this.v() * 100) / 100));
    }
    if (this.chance(0.5)) {
      parts.push(this.pair());
      parts.push(kind === 'linear' ? this.pair() : this.num(0));
      if (kind === 'radial' && this.chance(0.3)) parts.push(this.pair());
    }
    if (this.chance(0.3)) parts.push(this.pickS(['pad', 'repeat', 'reflect']));
    return parts.join(' ');
  }

  private points(least: number, most: number): string {
    const n = least + this.int(most - least + 1);
    const ps: string[] = [];
    for (let k = 0; k < n; k++) ps.push(this.pair());
    return ps.join(' ');
  }

  /** One command and what it takes. */
  private command(depth: number): string {
    switch (this.int(22)) {
      case 0: case 1: return `pen ${this.chance(0.3) ? this.gradient() : this.color() + (this.chance(0.3) ? ' ' + this.percent() : '')}`;
      case 2: case 3: return `fill-pen ${this.chance(0.3) ? this.gradient() : this.color() + (this.chance(0.3) ? ' ' + this.percent() : '')}`;
      case 4: return `line-width ${this.num()}`;
      case 5: return `line-cap ${this.pickS(['flat', 'square', 'round'])}`;
      case 6: return `line-join ${this.pickS(['miter', 'round', 'bevel'])}`;
      case 7: return `font [${this.chance(0.5) ? `size: ${this.num()} ` : ''}${this.chance(0.3) ? 'bold ' : ''}${this.chance(0.3) ? 'italic ' : ''}${this.chance(0.15) ? 'plain' : ''}]`;
      case 8: return `line ${this.points(2, this.chance(0.05) ? 40 : 4)}`;
      case 9: return `box ${this.pair()} ${this.pair()}${this.chance(0.3) ? ' ' + this.num() : ''}`;
      case 10: return `triangle ${this.points(3, 3)}`;
      case 11: return `polygon ${this.points(3, 6)}`;
      case 12: return `circle ${this.pair()} ${this.num()}${this.chance(0.3) ? ' ' + this.num() : ''}`;
      case 13: return `ellipse ${this.pair()} ${this.pair()}`;
      case 14: return `arc ${this.pair()} ${this.pair()} ${this.num()} ${this.num()}${this.chance(0.3) ? ' closed' : ''}`;
      case 15: return `curve ${this.points(3, 4)}`;
      case 16: return `text ${this.pair()} ${this.str()}`;
      case 17: return this.pickS([
        () => `translate ${this.pair()}`,
        () => `rotate ${this.num()}${this.chance(0.5) ? ' ' + this.pair() : ''}`,
        () => `scale ${this.num()}${this.chance(0.5) ? ' ' + this.num() : ''}`,
      ])();
      case 18: {
        if (this.chance(0.15)) return 'shadow off';
        const parts = ['shadow', this.pair()];
        if (this.chance(0.6)) {
          parts.push(this.num());
          if (this.chance(0.5)) parts.push(this.num());
        }
        if (this.chance(0.6)) {
          parts.push(this.pickV(COLORS));
          if (this.chance(0.4)) parts.push(this.percent());
        }
        if (this.chance(0.3)) parts.push('inset');
        return parts.join(' ');
      }
      case 19: {
        const mode = this.chance(0.5) ? ' ' + this.pickS(['replace', 'intersect', 'union', 'xor', 'exclude']) : '';
        const inner = depth < 3 && this.chance(0.5) ? ` [${this.block(depth + 1)}]` : '';
        return `clip ${this.pair()} ${this.pair()}${mode}${inner}`;
      }
      case 20: {
        const parts = ['image', this.pickS(['%pic.png', 'https://x.test/a.png', '%"a b.svg"'])];
        if (this.chance(0.7)) {
          parts.push(this.pair());
          if (this.chance(0.6)) parts.push(this.pair());
        }
        if (this.chance(0.3)) parts.push(`crop ${this.pair()} ${this.pair(1)}`);
        if (this.chance(0.3)) parts.push(this.percent());
        return parts.join(' ');
      }
      default: return depth < 3 ? `push [${this.block(depth + 1)}]` : 'line-width 1';
    }
  }

  /** A block's commands, without its brackets. Some commands are named with a set-word. */
  block(depth = 0): string {
    const n = this.int(depth === 0 ? 10 : 5) + (depth === 0 ? 1 : 0);
    const out: string[] = [];
    for (let k = 0; k < n; k++) out.push((this.chance(0.1) ? this.pickS(['sun: ', 'Bar-2: ', 'x: ', 'text: ']) : '') + this.command(depth));
    return out.join(' ');
  }
}
