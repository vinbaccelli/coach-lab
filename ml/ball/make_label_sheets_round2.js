// Second labelling round: candidates from the chosen ball track, from the top finder score, and random ones; away from round 1 frames.
const { createCanvas, loadImage } = require('/home/user/w14/node_modules/canvas');
const { execFileSync } = require('child_process'); const fs = require('fs');
const A = '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/audit', RL = '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/real';
const CL = { fh: [A + '/fh.json', RL + '/fh.webm'], night: [A + '/night.json', RL + '/night.webm'], img3904: [A + '/img3904.json', '/home/user/raw-footage/IMG_3904.mp4'], raw6664: [A + '/raw6664.json', '/home/user/raw-footage/IMG_6664.mp4'], raw6705: [A + '/raw6705.json', '/home/user/raw-footage/IMG_6705.mp4'], raw6768: [A + '/raw6768.json', '/home/user/raw-footage/IMG_6768.mp4'] };
const old = JSON.parse(fs.readFileSync('samples.json')); let seed = 99; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const samples = []; let id = old.length;
for (const [c, [js]] of Object.entries(CL)) {
  const r = JSON.parse(fs.readFileSync(js)); const T = r.frames[r.frames.length - 1].t;
  const used = old.filter((s) => s.clip === c).map((s) => s.t);
  const fr = r.frames.filter((f) => f.candidates.length && f.t > 0.3 && f.t < T - 0.3 && used.every((u) => Math.abs(u - f.t) > 0.15));
  // frames on a long tracker piece (where the old tracker believed in a ball)
  const onTrack = new Set(); for (const g of r.segments) if (g.points.length >= 8 && g.confidence > 0.5) for (const p of g.points) if (!p.interpolated) onTrack.add(p.t);
  const near = (f) => { let best = null, bd = 1e9; for (const g of r.segments) if (g.points.length >= 8 && g.confidence > 0.5) for (const p of g.points) { if (p.interpolated || Math.abs(p.t - f.t) > 0.02) continue; for (const k of f.candidates) { const d = Math.hypot(k.x - p.x, k.y - p.y); if (d < bd && d < 12) { bd = d; best = k; } } } return best; };
  const N = 70; const take = [];
  for (let i = 0; i < N; i++) {
    const f = fr[Math.floor((i + rnd() * 0.9) * fr.length / N)]; if (!f) continue; const cs = [...f.candidates].sort((a, b) => b.score - a.score);
    const tr = near(f); const mode = i % 5;
    const k = mode < 2 && tr ? tr : mode < 4 ? cs[0] : cs[Math.floor(rnd() * cs.length)];
    take.push({ f, k });
  }
  for (const { f, k } of take) samples.push({ id: id++, clip: c, t: +f.t.toFixed(4), x: Math.round(k.x), y: Math.round(k.y), s: +k.score.toFixed(2), w: r.w, h: r.h });
}
fs.writeFileSync('samples2.json', JSON.stringify(samples)); console.log(samples.length);
const cache = {}; const getFrame = (c, t) => { const k = c + t.toFixed(4); if (!cache[k]) cache[k] = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, t)), '-i', CL[c][1], '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'], { maxBuffer: 1 << 28 }); return cache[k]; };
(async () => {
  const COLS = 5, ROWS = 7, PER = COLS * ROWS, TW = 240, TH = 84, P = 78;
  for (let sh = 0; sh * PER < samples.length; sh++) {
    const cv = createCanvas(TW * COLS, TH * ROWS), g = cv.getContext('2d'); g.fillStyle = '#222'; g.fillRect(0, 0, cv.width, cv.height);
    for (let j = 0; j < PER; j++) {
      const s = samples[sh * PER + j]; if (!s) break; const ox = (j % COLS) * TW, oy = Math.floor(j / COLS) * TH;
      for (let d = -1; d <= 1; d++) { const im = await loadImage(getFrame(s.clip, s.t + d * 4 / 60)); const sx = im.width / s.w, R = 24; g.drawImage(im, s.x * sx - R, s.y * sx - R, 2 * R, 2 * R, ox + 3 + (d + 1) * (P + 1), oy + 3, P, P); }
      g.fillStyle = '#ff0'; g.font = 'bold 14px sans-serif'; g.fillText(String(s.id), ox + 5, oy + 15); g.strokeStyle = '#555'; g.strokeRect(ox, oy, TW, TH);
    }
    fs.writeFileSync(`lab2_${sh}.png`, cv.toBuffer('image/png'));
  }
})();
