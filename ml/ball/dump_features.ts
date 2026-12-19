// Features (the app's own ballFeatures) for the labelled samples, at detection resolution, causal frames.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { ballFeatures } from '@/lib/analytics/ball/ballVerifier';
const samples = JSON.parse(readFileSync('/home/user/ballset/samples_all.json', 'utf8')); const L = JSON.parse(readFileSync('/home/user/ballset/labels_all.json', 'utf8'));
const SRC: any = { fh: '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/real/fh.webm', night: '/tmp/claude-0/-home-user-coach-lab/331856e5-b882-5d3e-b731-7eb484c898c1/scratchpad/real/night.webm', img3904: '/home/user/raw-footage/IMG_3904.mp4', raw6664: '/home/user/raw-footage/IMG_6664.mp4', raw6705: '/home/user/raw-footage/IMG_6705.mp4', raw6768: '/home/user/raw-footage/IMG_6768.mp4' };
const LAG = 3, DET = 640;
async function clip(c: string) {
  const mine = samples.filter((s: any) => s.clip === c && L[String(s.id)] !== undefined); if (!mine.length) return [];
  const s0 = mine[0], sc = Math.min(1, DET / s0.w), cw = Math.round(s0.w * sc), ch = Math.round(s0.h * sc), n = cw * ch * 4;
  const out: any[] = []; const buf: Uint8ClampedArray[] = []; let f = 0, raw = Buffer.alloc(0);
  const byFrame = new Map<number, any[]>(); for (const s of mine) { const k = Math.round(s.t * 60); (byFrame.get(k) ?? byFrame.set(k, []).get(k)!).push(s); }
  const ff = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-i', SRC[c], '-vf', `scale=${cw}:${ch}`, '-pix_fmt', 'rgba', '-f', 'rawvideo', '-']);
  await new Promise<void>((res) => {
    ff.stdout.on('data', (d: Buffer) => { raw = Buffer.concat([raw, d]); while (raw.length >= n) {
      const fr = new Uint8ClampedArray(raw.subarray(0, n)); raw = raw.subarray(n); buf.push(fr); if (buf.length > 2 * LAG + 1) buf.shift();
      for (const s of byFrame.get(f) ?? []) out.push({ id: s.id, clip: c, y: L[String(s.id)] === 1 ? 1 : 0, lab: L[String(s.id)], f: ballFeatures(fr, buf.length > LAG ? buf[buf.length - 1 - LAG] : null, buf.length > 2 * LAG ? buf[buf.length - 1 - 2 * LAG] : null, cw, ch, s.x * sc, s.y * sc, s.s) });
      f++; } });
    ff.on('close', () => res());
  });
  return out;
}
(async () => { const all: any[] = []; for (const c of Object.keys(SRC)) all.push(...(await clip(c))); writeFileSync('/home/user/ballset/feat_all.json', JSON.stringify(all)); console.log(all.length); })();
