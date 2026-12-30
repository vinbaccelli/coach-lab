// Small far-ball candidates (lib/analytics/ball/smallBall.ts, full resolution) for every picture of a clip, for training and
// testing our own far-ball model. usage: npx tsx ml/ball/dump_small.ts <video> <w> <h> <fps> <out.json>
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { SmallBallFinder } from '@/lib/analytics/ball/smallBall';
import { detectionLag } from '@/lib/analytics/ball/frameSampling';
const [file, wS, hS, fpsS, out] = process.argv.slice(2);
const w = Number(wS), h = Number(hS), fps = Number(fpsS), n = w * h * 4, lag = detectionLag(fps);
const finder = new SmallBallFinder(w, h); const prev: Uint8ClampedArray[] = []; const frames: Array<{ f: number; c: number[][] }> = [];
let f = 0, buf = Buffer.alloc(0);
const ff = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-pix_fmt', 'rgba', '-f', 'rawvideo', '-']);
ff.stdout.on('data', (d: Buffer) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= n) {
    const cur = new Uint8ClampedArray(buf.subarray(0, n)); buf = buf.subarray(n);
    const c = finder.step(cur, prev.length >= lag ? prev[prev.length - lag] : null).candidates;
    if (c.length) frames.push({ f, c: c.map((q) => [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10, Math.round(q.score * 100) / 100, q.area]) });
    prev.push(cur); while (prev.length > lag) prev.shift(); f++;
  }
});
ff.on('close', () => { writeFileSync(out, JSON.stringify({ w, h, fps, lag, n: f, frames })); console.log(out, 'pictures', f, 'with candidates', frames.length, 'candidates', frames.reduce((s, q) => s + q.c.length, 0)); });
