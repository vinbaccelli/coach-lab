/**
 * Plain geometry after the cut-out network, for three things it still gets wrong on courts it never saw: a ball or a speck beside the
 * player, a hole inside a plain shirt, and a blurred racket head that came loose from the hand. No canvas in here, so it is tested as is.
 * All limits are parts of the player's height.
 */
const SPECK = 0.0012, HOLE = 0.02, LIKER = 0.6, RING = 0.02, AROUND = 0.12, PIECE = 0.003, TIE_FAR = 0.09, TIE_WIDE = 0.013;

/** Connected pieces of the pixels equal to `value`: a number per pixel (0 = none) and the pixels of every piece. */
function pieces(a: Uint8Array, w: number, h: number, value: 0 | 1, corners: boolean): { id: Int32Array; list: Int32Array[] } {
  const id = new Int32Array(w * h), todo = new Int32Array(w * h), list: Int32Array[] = [];
  for (let s = 0; s < a.length; s++) {
    if (a[s] !== value || id[s]) continue;
    const n = list.length + 1; let end = 1; todo[0] = s; id[s] = n;
    for (let at = 0; at < end; at++) {
      const p = todo[at], x = p % w, y = (p - x) / w;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        if ((!i && !j) || (!corners && i && j) || x + i < 0 || y + j < 0 || x + i >= w || y + j >= h) continue;
        const q = p + j * w + i;
        if (a[q] === value && !id[q]) { id[q] = n; todo[end++] = q; }
      }
    }
    list.push(todo.slice(0, end));
  }
  return { id, list };
}

const largest = (list: Int32Array[]) => list.reduce((b, p, i) => (p.length > list[b].length ? i : b), 0);

/** Pieces too small to be a racket go: balls, bits of a line. The player always stays. */
export function dropSpecks(on: Uint8Array, w: number, h: number, height: number): Uint8Array {
  const out = on.slice(), { list } = pieces(on, w, h, 1, true);
  if (list.length < 2) return out;
  const main = largest(list);
  list.forEach((p, i) => { if (i !== main && p.length < SPECK * height * height) for (const q of p) out[q] = 0; });
  return out;
}

/** The value a quarter (or half) of the way up. */
const rank = (v: number[], part: number) => { const s = Float64Array.from(v).sort(), t = (s.length - 1) * part, i = Math.floor(t); return s[i] + (s[Math.min(s.length - 1, i + 1)] - s[i]) * (t - i); };

/** Closed holes whose colour is clearly nearer to the player around them than to the court outside. The court seen between arm and body stays open. */
export function fillHoles(on: Uint8Array, w: number, h: number, rgba: ArrayLike<number>, height: number): Uint8Array {
  const out = on.slice(), near = Math.max(2, Math.floor(RING * height)), far = Math.max(near + 1, Math.floor(AROUND * height)), step = new Int32Array(w * h), todo = new Int32Array(w * h);
  for (const hole of pieces(on, w, h, 0, false).list) {
    if (hole.length > HOLE * height * height || hole.some((p) => p % w === 0 || p % w === w - 1 || p < w || p >= w * (h - 1))) continue;
    const c = [0, 1, 2].map((k) => rank(Array.from(hole, (p) => rgba[p * 4 + k]), 0.5));
    const off = (p: number) => Math.hypot(rgba[p * 4] - c[0], rgba[p * 4 + 1] - c[1], rgba[p * 4 + 2] - c[2]);
    const player: number[] = [], court: number[] = [];
    let end = 0; for (const p of hole) { step[p] = 1; todo[end++] = p; }
    for (let at = 0; at < end; at++) {
      const p = todo[at], d = step[p] - 1, x = p % w, y = (p - x) / w;
      if (d > 0) { if (!on[p]) court.push(off(p)); else if (d <= near) player.push(off(p)); }
      if (d >= far) continue;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { const q = j * w + i; if (!step[q]) { step[q] = step[p] + 1; todo[end++] = q; } }
    }
    for (let at = 0; at < end; at++) step[todo[at]] = 0;
    // no court close by (a hole in the middle of a big body): compare with all of it
    if (court.length < 20) for (let p = 0; p < on.length; p += 3) if (!on[p]) court.push(off(p));
    if (player.length && court.length && rank(player, 0.25) < LIKER * rank(court, 0.25)) for (const p of hole) out[p] = 1;
  }
  return out;
}

/** A racket is always held: a loose piece big enough to be its head gets a thin bridge to the player, where the blurred shaft is. */
export function tieRacket(on: Uint8Array, w: number, h: number, height: number): Uint8Array {
  const out = on.slice(), { list } = pieces(on, w, h, 1, true);
  if (list.length < 2) return out;
  const rim = (p: Int32Array) => p.filter((q) => { const x = q % w; return x === 0 || x === w - 1 || q < w || q >= w * (h - 1) || !on[q - 1] || !on[q + 1] || !on[q - w] || !on[q + w]; });
  const main = largest(list), body = rim(list[main]), r = Math.max(1, (TIE_WIDE * height) / 2);
  list.forEach((piece, i) => {
    if (i === main || piece.length < PIECE * height * height) return;
    let best = Infinity, from = 0, to = 0;
    for (const p of rim(piece)) { const x = p % w, y = (p - x) / w; for (const q of body) { const u = q % w, d = (u - x) ** 2 + ((q - u) / w - y) ** 2; if (d < best) { best = d; from = p; to = q; } } }
    const d = Math.sqrt(best);
    if (d > TIE_FAR * height) return;
    const x0 = from % w, y0 = (from - x0) / w, x1 = to % w, y1 = (to - x1) / w, n = Math.max(1, Math.ceil(d * 2));
    for (let s = 0; s <= n; s++) {
      const cx = x0 + ((x1 - x0) * s) / n, cy = y0 + ((y1 - y0) * s) / n;
      for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(h - 1, cy + r); y++) for (let x = Math.max(0, Math.ceil(cx - r)); x <= Math.min(w - 1, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) out[y * w + x] = 1;
    }
  });
  return out;
}

/** All three, in the order they were measured in. `rgba`: the same square of the picture. */
export function tidyPlayer(on: Uint8Array, w: number, h: number, rgba: ArrayLike<number>, height: number): Uint8Array {
  return tieRacket(fillHoles(dropSpecks(on, w, h, height), w, h, rgba, height), w, h, height);
}
