/**
 * The skeleton model's answer as one block of numbers: 33 points x (x, y, visibility) per person. The model's own numbers are 32-bit,
 * so nothing is rounded: unpacked, they are the same as the model gave in the page.
 */
export type Landmark = { x: number; y: number; visibility?: number };
const POINTS = 33;

export function packLandmarks(people: ReadonlyArray<ReadonlyArray<{ x?: number; y?: number; visibility?: number }>>): Float32Array {
  const out = new Float32Array(people.length * POINTS * 3);
  people.forEach((p, i) => { for (let j = 0; j < POINTS; j++) { const k = (i * POINTS + j) * 3, q = p[j]; out[k] = q?.x ?? 0; out[k + 1] = q?.y ?? 0; out[k + 2] = q?.visibility ?? NaN; } });
  return out;
}

export function unpackLandmarks(a: Float32Array): Landmark[][] {
  const out: Landmark[][] = [];
  for (let i = 0; i + POINTS * 3 <= a.length; i += POINTS * 3) {
    const p: Landmark[] = [];
    for (let j = 0; j < POINTS; j++) { const k = i + j * 3, v = a[k + 2]; p.push({ x: a[k], y: a[k + 1], visibility: Number.isNaN(v) ? undefined : v }); }
    out.push(p);
  }
  return out;
}
