// The points that bound what an arc or a curve draws: its ends and where it turns back along an axis, not the
// whole ellipse an arc is cut from nor the control points a curve bends towards. A gradient pen laid along a
// flat or upright one spans these.

type Pt = [number, number];

/** The points that bound an arc: angles in degrees, 0 at three o'clock, going clockwise, as in Red. */
export function arcExtent(cx: number, cy: number, rx: number, ry: number, begin: number, sweep: number, closed: boolean): Pt[] {
  const at = (deg: number): Pt => {
    const r = (deg * Math.PI) / 180;
    return [cx + rx * Math.cos(r), cy + ry * Math.sin(r)];
  };
  const lo = Math.min(begin, begin + sweep);
  const hi = Math.max(begin, begin + sweep);
  const out: Pt[] = [at(begin), at(begin + sweep)];
  // each side of the ellipse the sweep passes, every quarter turn; a full turn passes them all
  const top = Math.min(hi, lo + 360);
  for (let q = Math.ceil(lo / 90) * 90; q <= top; q += 90) out.push(at(q));
  if (closed) out.push([cx, cy]);
  return out;
}

/** The points that bound a curve through 3 points (one bend) or 4 (two). */
export function curveExtent(ps: Pt[]): Pt[] {
  const out: Pt[] = [ps[0]!, ps[ps.length - 1]!];
  for (const axis of [0, 1]) {
    for (const t of turns(ps.map(p => p[axis]!))) out.push(bezier(ps, t));
  }
  return out;
}

/** Where along a curve, between its ends, it turns back along one axis. */
function turns(v: number[]): number[] {
  const inside = (t: number): boolean => t > 0 && t < 1;
  if (v.length === 3) {
    const d = v[0]! - 2 * v[1]! + v[2]!;
    return d === 0 ? [] : [(v[0]! - v[1]!) / d].filter(inside);
  }
  const a = v[1]! - v[0]!, b = v[2]! - v[1]!, c = v[3]! - v[2]!;
  // the speed along the axis, (a - 2b + c)t² + 2(b - a)t + a, is 0
  const qa = a - 2 * b + c, qb = 2 * (b - a), qc = a;
  if (Math.abs(qa) < 1e-12) return qb === 0 ? [] : [-qc / qb].filter(inside);
  const disc = qb * qb - 4 * qa * qc;
  if (disc < 0) return [];
  const r = Math.sqrt(disc);
  return [(-qb + r) / (2 * qa), (-qb - r) / (2 * qa)].filter(inside);
}

function bezier(ps: Pt[], t: number): Pt {
  const u = 1 - t;
  const w = ps.length === 3 ? [u * u, 2 * u * t, t * t] : [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [w.reduce((s, k, j) => s + k * ps[j]![0], 0), w.reduce((s, k, j) => s + k * ps[j]![1], 0)];
}
