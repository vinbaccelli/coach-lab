/**
 * A real camera from the court marks: square pixels, looking through the middle of the picture, one focal length, one place, one direction.
 * camera.ts finds the height direction from the net marks alone; those lie in one plane, so it can end up with a camera that cannot exist
 * (inside the court, squashed pixels) and wrong ball speeds and heights although every mark fits (KNOWN_ISSUES 140).
 * Seven unknowns, and four floor marks already give eight numbers: the net marks are welcome, not needed. Pure.
 */
import type { Mat3, Pt } from '@/lib/analytics/calibration/court';

export interface RealMark { x: number; y: number; z: number; image: Pt }
export interface RealCamera { P: number[][]; focal: number; place: [number, number, number]; rmsPx: number }
type V = number[];

const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V) => Math.hypot(...a), unit = (a: V): V => a.map((v) => v / norm(a));
/** Rotation vector -> matrix (Rodrigues). */
function rot(r: V): number[][] {
  const a = norm(r); if (a < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const [x, y, z] = r.map((v) => v / a), c = Math.cos(a), s = Math.sin(a), k = 1 - c;
  return [[c + x * x * k, x * y * k - z * s, x * z * k + y * s], [y * x * k + z * s, c + y * y * k, y * z * k - x * s], [z * x * k - y * s, z * y * k + x * s, c + z * z * k]];
}
const mul = (A: number[][], B: number[][]) => A.map((r) => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
function solve(A: number[][], b: V): V | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-300) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const k = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= k * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** The camera that fits the marks best, or null. `floor` is the floor map (court metres -> pixels) the search starts from; size = the picture. */
export function realCamera(marks: readonly RealMark[], floor: Mat3, size: { w: number; h: number }): RealCamera | null {
  if (marks.length < 4 || !(size.w > 0) || !(size.h > 0)) return null;
  const cx = size.w / 2, cy = size.h / 2, big = Math.max(size.w, size.h);
  let best: { q: V; R: number[][]; e: number } | null = null;
  for (const f0 of [0.6, 0.9, 1.4, 2.2]) {
    const f = f0 * big, col = (j: number): V => { const w = floor[6 + j]; return [(floor[j] - cx * w) / f, (floor[3 + j] - cy * w) / f, w]; };
    let a = col(0), b = col(1), c = col(2); const l = 2 / (norm(a) + norm(b)); [a, b, c] = [a, b, c].map((v) => v.map((x) => x * l));
    // The court lies in front of the camera.
    const mid = marks.reduce((s, m) => s + a[2] * m.x + b[2] * m.y + c[2], 0); if (mid < 0) [a, b, c] = [a, b, c].map((v) => v.map((x) => -x));
    const r1 = unit(a), r3 = unit(cross(a, b)), r2 = cross(r3, r1);
    let R = [0, 1, 2].map((i) => [r1[i], r2[i], r3[i]]), q: V = [Math.log(f), c[0], c[1], c[2]]; // log focal, place in camera space
    const see = (Q: V, RR: number[][]): V | null => {
      const out: V = [], F = Math.exp(Q[0]);
      for (const m of marks) { const p = RR.map((r, i) => r[0] * m.x + r[1] * m.y + r[2] * m.z + Q[1 + i]); if (p[2] < 0.05) return null; out.push((F * p[0]) / p[2] + cx - m.image.x, (F * p[1]) / p[2] + cy - m.image.y); }
      return out;
    };
    let r = see(q, R); if (!r) continue;
    let e = r.reduce((s, v) => s + v * v, 0), lam = 1e-3;
    for (let it = 0; it < 60; it++) {
      const J: number[][] = [], h = [1e-5, 1e-4, 1e-4, 1e-4, 1e-5, 1e-5, 1e-5];
      for (let k = 0; k < 7; k++) { const Q = [...q]; let RR = R; if (k < 4) Q[k] += h[k]; else { const d = [0, 0, 0]; d[k - 4] = h[k]; RR = mul(rot(d), R); } const s = see(Q, RR); if (!s) { J.length = 0; break; } J.push(s.map((v, i) => (v - r![i]) / h[k])); }
      if (J.length < 7) break;
      const g = J.map((c1) => -c1.reduce((s, v, i) => s + v * r![i], 0)), A = J.map((c1) => J.map((c2) => c1.reduce((s, v, i) => s + v * c2[i], 0)));
      let moved = false;
      for (let t = 0; t < 8 && !moved; t++) {
        const d = solve(A.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lam) + 1e-12 : v))), g); if (!d) break;
        const Q = q.map((v, i) => v + d[i]), RR = mul(rot(d.slice(4)), R), s = see(Q, RR), E = s ? s.reduce((x, v) => x + v * v, 0) : Infinity;
        if (E < e) { moved = e - E > 1e-9 * e; q = Q; R = RR; r = s; e = E; lam = Math.max(1e-9, lam / 5); if (!moved) break; } else lam *= 6;
      }
      if (!moved) break;
    }
    if (!best || e < best.e) best = { q, R, e };
  }
  if (!best) return null;
  const { q, R, e } = best, F = Math.exp(q[0]), t = q.slice(1, 4), place = [0, 1, 2].map((i) => -(R[0][i] * t[0] + R[1][i] * t[1] + R[2][i] * t[2])) as [number, number, number];
  const Rt = R.map((r, i) => [...r, t[i]]), P = [Rt[0].map((v, j) => F * v + cx * Rt[2][j]), Rt[1].map((v, j) => F * v + cy * Rt[2][j]), Rt[2]];
  return Number.isFinite(e) ? { P, focal: F, place, rmsPx: Math.sqrt(e / marks.length) } : null;
}

/** Can this be a camera at a tennis court? Above the ground, not absurdly far, a lens that exists. */
export function believable(c: RealCamera, size: { w: number; h: number }): boolean {
  const big = Math.max(size.w, size.h);
  return c.place[2] > 0.3 && c.place[2] < 40 && Math.hypot(c.place[0] - 4, c.place[1] - 12) < 120 && c.focal > 0.35 * big && c.focal < 12 * big;
}
