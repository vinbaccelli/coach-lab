// node heat_score.mjs <clip> <heat.json>: the detector's places through the app's own tracker and piece choice (Node 22.18+ reads the .ts files directly).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { trackBall } from '../../lib/analytics/ball/track.ts';
import { chooseBallPieces } from '../../lib/analytics/ball/ballPieces.ts';
const [c, file] = process.argv.slice(2), D = fileURLToPath(new URL('./data/truth/', import.meta.url)), J = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const { fps, w, h, videoFps, times } = J(D + 'frame_times.json')[c], heat = J(file), T = times[times.length - 1];
const truth = c === '3904' ? J(D + 'IMG_3904_colour.json').map((q) => ({ t: q.f / videoFps, x: q.x, y: q.y })) : J(D + `IMG_${c}.json`);
const sets = { known: truth }; if (c === '6664') sets.far = J(D + 'IMG_6664_far.json');
for (const thr of [0.2, 0.3, 0.4]) {
  const frames = times.map((t) => ({ t, candidates: heat[Math.min(heat.length - 1, Math.round(t * videoFps))].filter((q) => q[2] >= thr).map((q) => ({ x: q[0], y: q[1], score: Math.min(1, 0.3 + q[2]) })) }));
  const ch = chooseBallPieces(trackBall(frames, { fps, frameDiagPx: Math.hypot(w, h) }).segments, w);
  const on = (Q) => Q.filter((q) => { const g = ch.find((s) => s.start - 0.02 <= q.t && q.t <= s.end + 0.02); return g && g.points.some((p) => Math.abs(p.t - q.t) <= 2.5 / 60 && Math.hypot(p.x - q.x, p.y - q.y) <= 14); }).length;
  let shown = 0, all = 0; for (let t = 0.2; t < T; t += 0.1) { all++; if (ch.some((s) => s.start - 0.02 <= t && t <= s.end + 0.02)) shown++; }
  console.log(`${c} at ${thr}: ` + Object.entries(sets).map(([k, Q]) => `${k} balls on track ${on(Q)}/${Q.length}`).join(', ') + `, shown ${shown}/${all}`);
}
