// Build candidate samples + labelling sheets from our own footage. Usage: node mk.js
const { createCanvas, loadImage } = require('/home/user/w14/node_modules/canvas');
const { execFileSync } = require('child_process'); const fs = require('fs');
const A = '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/audit';
const CL = { fh: [A + '/fh.json', '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/real/fh.webm'], night: [A + '/night.json', '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/real/night.webm'], img3904: [A + '/img3904.json', '/home/user/raw-footage/IMG_3904.mp4'], raw6664: [A + '/raw6664.json', '/home/user/raw-footage/IMG_6664.mp4'], raw6705: [A + '/raw6705.json', '/home/user/raw-footage/IMG_6705.mp4'], raw6768: [A + '/raw6768.json', '/home/user/raw-footage/IMG_6768.mp4'] };
let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const samples = [];
for (const [c, [js]] of Object.entries(CL)) {
  const r = JSON.parse(fs.readFileSync(js)); const fr = r.frames.filter((f) => f.candidates.length && f.t > 0.3 && f.t < r.frames[r.frames.length - 1].t - 0.3);
  const N = 30; for (let i = 0; i < N; i++) {
    const f = fr[Math.floor((i + rnd() * 0.9) * fr.length / N)]; const cs = [...f.candidates].sort((a, b) => b.score - a.score);
    const pick = [cs[0]]; if (cs.length > 1) pick.push(cs[1 + Math.floor(rnd() * (cs.length - 1))]);
    for (const k of pick) samples.push({ clip: c, t: +f.t.toFixed(4), x: Math.round(k.x), y: Math.round(k.y), s: +k.score.toFixed(2), w: r.w, h: r.h });
  }
}
samples.forEach((s, i) => (s.id = i)); fs.writeFileSync('samples.json', JSON.stringify(samples)); console.log(samples.length, 'samples');
const frameCache = {}; const getFrame = (c, t) => { const k = c + t.toFixed(4); if (!frameCache[k]) frameCache[k] = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, t)), '-i', CL[c][1], '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'], { maxBuffer: 1 << 28 }); return frameCache[k]; };
(async () => {
  const PER = 32, TW = 300, TH = 104;
  for (let sh = 0; sh * PER < samples.length; sh++) {
    const cv = createCanvas(TW * 4, TH * 8), g = cv.getContext('2d'); g.fillStyle = '#222'; g.fillRect(0, 0, cv.width, cv.height);
    for (let j = 0; j < PER; j++) {
      const s = samples[sh * PER + j]; if (!s) break; const ox = (j % 4) * TW, oy = Math.floor(j / 4) * TH;
      for (let d = -1; d <= 1; d++) {
        const im = await loadImage(getFrame(s.clip, s.t + d * 4 / 60)); const sx = im.width / s.w, R = 24;
        g.drawImage(im, s.x * sx - R, s.y * sx - R, 2 * R, 2 * R, ox + 4 + (d + 1) * 96, oy + 4, 92, 92);
      }
      g.fillStyle = '#ff0'; g.font = 'bold 16px sans-serif'; g.fillText(String(s.id), ox + 6, oy + 18); g.strokeStyle = '#555'; g.strokeRect(ox, oy, TW, TH);
    }
    fs.writeFileSync(`lab_${sh}.png`, cv.toBuffer('image/png'));
  }
})();
