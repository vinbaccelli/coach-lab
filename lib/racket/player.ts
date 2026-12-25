/** Where the near player is and how tall, from the app's own skeleton: the racket model looks at windows of player heights. Pure. */
export interface Joint { x: number; y: number; score: number; name: string }
export interface PlayerAt { t: number; x: number; y: number; h: number }

const MIN = 0.3;
/** One skeleton: the body's middle (halfway from the head to the feet) and its height. Null when head or feet were not seen. */
export function playerOf(t: number, kps: readonly Joint[] | null | undefined): PlayerAt | null {
  if (!kps) return null;
  const at = (names: string[]) => {
    const p = kps.filter((k) => names.includes(k.name) && k.score >= MIN && Number.isFinite(k.x) && Number.isFinite(k.y));
    return p.length ? { x: p.reduce((a, k) => a + k.x, 0) / p.length, y: p.reduce((a, k) => a + k.y, 0) / p.length, low: Math.max(...p.map((k) => k.y)) } : null;
  };
  const head = at(['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear']), feet = at(['left_ankle', 'right_ankle']);
  const hips = at(['left_hip', 'right_hip']), shoulders = at(['left_shoulder', 'right_shoulder']);
  if (!head || !feet || !(hips || shoulders)) return null;
  const span = feet.low - head.y;
  if (!(span > 8)) return null;
  // The eyes are about 0.93 of the height above the ground, the ankles 0.05.
  const h = span / 0.88, mid = hips && shoulders ? (hips.x + shoulders.x) / 2 : (hips ?? shoulders)!.x;
  return { t, x: mid, y: head.y - 0.07 * h + h / 2, h };
}

/**
 * The player through the section: one height (standing, so the tallest usual one) and the place at any time, between two skeletons
 * on a straight line. Null when the player was hardly seen.
 */
export function playerTrack(list: ReadonlyArray<PlayerAt | null>): { h: number; at: (t: number) => { x: number; y: number } } | null {
  const seen = list.filter((p): p is PlayerAt => !!p).sort((a, b) => a.t - b.t);
  if (seen.length < 2 || seen.length < 0.4 * list.length) return null;
  const hs = seen.map((p) => p.h).sort((a, b) => a - b), h = hs[Math.floor(0.8 * (hs.length - 1))];
  // Somebody else for a moment: a place further from both neighbours than a player can move.
  const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  const p = seen.map((q, i) => { const w = seen.slice(Math.max(0, i - 2), i + 3), x = mid(w.map((k) => k.x)), y = mid(w.map((k) => k.y)); return Math.hypot(q.x - x, q.y - y) > 0.35 * h ? { ...q, x, y } : q; });
  return {
    h,
    at: (t) => {
      let i = 0;
      while (i < p.length - 1 && p[i + 1].t < t) i++;
      const a = p[i], b = p[Math.min(p.length - 1, i + 1)], k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    },
  };
}

/** Can a player this tall be the locked one? Somebody on the other side of the net has a very different size. No lock: yes. */
export function fitsLock(h: number, box: { y0: number; y1: number } | null | undefined): boolean {
  if (!box) return true;
  const k = (box.y1 - box.y0) / 0.9 / h; // the box goes from the eyes to the feet; a crouch makes it smaller
  return k > 0.5 && k < 1.7;
}
