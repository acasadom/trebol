// Affine transforms for the draw dialect: where the space a shape is drawn in sits on the canvas, after the
// translates, rotates and scales before it. SVG does the drawing with nested transforms; these are for what
// must be worked out ahead, such as how much room a shadow needs around a shape drawn small or turned.

/** An affine transform, as SVG's matrix(a b c d e f). */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** a then b: what b does, then what a does, as nested SVG transforms compose. */
export function times(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function inverse(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  // a scale by 0 squashes everything to nothing: nothing drawn after it shows, so any inverse will do
  if (det === 0) return IDENTITY;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

export const translated = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scaled = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];
export function rotated(deg: number, c: [number, number] | null): Matrix {
  const r = (deg * Math.PI) / 180;
  const turn: Matrix = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
  return c === null ? turn : times(times(translated(c[0], c[1]), turn), translated(-c[0], -c[1]));
}
