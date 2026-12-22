// Current candidates (t*.json) vs the held-out detector's (heat_*.json) vs both, through the app's tracker and piece choice.
import fs from 'fs';
import { trackBall } from '/home/user/w14/lib/analytics/ball/track';
import { chooseBallPieces } from '/home/user/w14/lib/analytics/ball/ballPieces';
const G = '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/';
const J = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const FPS: any = { '6664': 60, '6705': 60, '6768': 60, '3904': 60000 / 1001 };
for (const c of process.argv[2].split(',')) {
  if (!fs.existsSync(`${G}gt/heat_${c}.json`)) continue;
  const base = J(`${G}gt/t${c}.json`), heat = J(`${G}gt/heat_${c}.json`), w = base.w, h = base.h, T = base.frames[base.frames.length - 1].t;
  const truth = c === '3904' ? J(G + 'v3904/truth.json').filter((r: any) => r.x !== null) : J(`${G}gt/truth${c}.json`);
  const far = c === '6664' ? J(G + 'far/truth.json').map((q: any) => { const f = Math.round((1 + .4 * q[0]) * 60); return { t: 15 + f / 60, x: q[1], y: q[2] }; }) : [];
  const at = (f: any) => heat[Math.min(heat.length - 1, Math.max(0, Math.round(f.t * FPS[c])))].map((q: any) => ({ x: q[0], y: q[1], score: q[2] }));
  const V: Record<string, (f: any) => any[]> = { current: (f) => f.candidates };
  for (const thr of [.2, .3, .4]) V['heat ' + thr] = (f) => at(f).filter((q: any) => q.score >= thr).map((q: any) => ({ ...q, score: Math.min(1, .3 + q.score) }));
  V['both .3'] = (f) => { const a = at(f).filter((q: any) => q.score >= .3).map((q: any) => ({ ...q, score: Math.min(1, .3 + q.score) })); return [...a, ...f.candidates.filter((k: any) => !a.some((q: any) => Math.hypot(q.x - k.x, q.y - k.y) < 8)).map((k: any) => ({ ...k, score: k.score * .7 }))]; };
  for (const [name, fn] of Object.entries(V)) {
    const frames = base.frames.map((f: any) => ({ t: f.t, candidates: fn(f) })), r = trackBall(frames, { fps: base.fps, frameDiagPx: Math.hypot(w, h) }), ch = chooseBallPieces(r.segments, w);
    const on = (Q: any[]) => Q.filter((q) => { const g = ch.find((s) => s.start - .02 <= q.t && q.t <= s.end + .02); return g && g.points.some((p) => Math.abs(p.t - q.t) <= 2.5 / 60 && Math.hypot(p.x - q.x, p.y - q.y) <= 14); }).length;
    let cov = 0; const P: any[] = [];
    for (let t = .2; t < T; t += .1) { const g = ch.find((s) => s.start - .02 <= t && t <= s.end + .02); if (!g) { P.push({ t: +t.toFixed(3), p: null }); continue; } cov++; const p = g.points.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)); P.push({ t: +t.toFixed(3), p: { x: p.x, y: p.y, interp: p.interpolated } }); }
    fs.writeFileSync(`${G}gt/j_${c}_${name.replace(/ /g, '')}.json`, JSON.stringify(P));
    console.log(c, name.padEnd(9), `known balls on track ${on(truth)}/${truth.length}`, far.length ? `| far ${on(far)}/${far.length}` : '', `| shown ${cov}/${P.length}`);
  }
}
