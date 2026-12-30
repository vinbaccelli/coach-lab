// Runs in the browser: the app's own code (lib/analytics/players) and engine over one scene. Bundled by run.mjs.
import { SeededPose } from '@/lib/analytics/players/seededPose';
import { followParts, readStrokes, seedMoments } from '@/lib/analytics/players/readPlayers';
import { farRect } from '@/lib/analytics/players/court';
import { planParts, wantPicture } from '@/lib/analytics/players/plan';
window.go = async (scene, model) => {
  const J = await (await fetch(`/job/${scene}`)).json(), { w, h, cal, n } = J, rect = farRect(cal, w, h);
  const pics = async (a, b) => { const r = await fetch(`/pictures/${scene}?x=${rect.x}&y=${rect.y}&w=${rect.w}&h=${rect.h}&a=${a}&b=${b}`), u = new Uint8ClampedArray(await r.arrayBuffer()), s = rect.w * rect.h * 4; return Array.from({ length: u.length / s }, (_, i) => ({ t: (a + i) / 30, x: rect.x, y: rect.y, scale: 1, w: rect.w, h: rect.h, rgba: u.slice(i * s, (i + 1) * s) })); };
  let engine = null;
  for (const m of seedMoments(J.near, w, h)) {
    const im = new Image(); im.src = `/still/${scene}?i=${Math.round(m.t * 30)}`; await im.decode();
    const px = Math.min(512, Math.round(m.side)), c = document.createElement('canvas'); c.width = c.height = px;
    c.getContext('2d').drawImage(im, m.cx - m.side / 2, m.cy - m.side / 2, m.side, m.side, 0, 0, px, px);
    const seed = { image: c, box: { cx: px / 2, cy: px / 2, side: px } };
    if (engine) engine.startOn(seed); else engine = await SeededPose.create(seed, model);
    if (engine?.ready()) break;
  }
  if (!engine) return { error: 'no engine' };
  const parts = planParts(J.hits, 0, n / 30, 1, J.others), t0 = performance.now();
  const read = async (p) => { let last = -Infinity; return (await pics(Math.max(0, Math.ceil(p.start * 30)), Math.min(n, Math.floor(p.end * 30) + 1))).filter((q) => wantPicture(p, q.t, last, 15) && ((last = q.t), true)); };
  const still = async (ts) => { const o = []; for (const t of ts) { const i = Math.min(n - 1, Math.round(t * 30)); o.push(...(await pics(i, i + 1))); } return o; };
  const r = await followParts({ cal, parts, near: J.near, detect: engine.detect, read, still, ball: J.ball });
  const out = { scene, ms: performance.now() - t0, looks: engine.cost().looks, poses: r.done.flatMap((d) => d.poses), parts: r.done.map((d) => ({ hit: d.part.hit, mover: d.follow.mover, people: d.follow.people, refused: d.follow.refused, racket: d.follow.racket, side: d.follow.racketSide, ballSide: d.follow.ballSide, clothes: d.follow.clothes })), usual: r.usual, strokes: readStrokes(r.done.map((d) => ({ t: d.part.hit, poses: d.poses, follow: d.follow })), r.usual) };
  engine.close();
  return out;
};
