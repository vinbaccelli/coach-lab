/**
 * Where the player stands in every picture around the marked strokes, from OUR OWN skeleton (lib/ownSkeleton) and the app's own
 * playerOf/playerTrack, so training windows sit where the app's windows sit. Needed by prepare.py. Nothing here runs in the app.
 * usage: npx tsx ml/racket/players.mts FFMPEG video.mp4 clip out.json pictures-before-and-after labels.json [more labels]
 */
import { spawn } from 'node:child_process'; import { readFileSync, writeFileSync } from 'node:fs'; import { dirname, join } from 'node:path'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
import * as tf from '@tensorflow/tfjs-core'; import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import { PlayerFinder, PlayerFollower, type Three } from '../../lib/ownSkeleton/follow'; import { JOINTS, SkeletonNet } from '../../lib/ownSkeleton/net'; import { BytesPicture } from '../../lib/ownSkeleton/picture'; import { playerOf, playerTrack } from '../../lib/racket/player';

const [ffmpeg, video, clip, out, pad, ...files] = process.argv.slice(2), ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
setWasmPaths(dirname(createRequire(import.meta.url).resolve('@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm')) + '/');
if (!(await tf.setBackend('wasm'))) throw new Error('no wasm'); await tf.ready();
const model = (e: string) => readFileSync(join(ROOT, `public/models/own-skeleton/skel_r6.${e}`)), bin = model('bin');
const net = new SkeletonNet(tf, JSON.parse(model('json').toString()), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length) as ArrayBuffer);

type Mark = { clip: string; stroke: number; frame: number; h: number; p?: number[][] };
const marks = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as Mark[]).filter((d) => d.clip === clip), runs: Array<[number, number]> = [];
for (const s of new Set(marks.map((d) => d.stroke))) { const f = marks.filter((d) => d.stroke === s).map((d) => d.frame); runs.push([Math.max(0, Math.min(...f) - +pad), Math.max(...f) + +pad]); }
runs.sort((a, b) => a[0] - b[0]); for (let i = 1; i < runs.length; ) if (runs[i][0] <= runs[i - 1][1] + 1) { runs[i - 1][1] = Math.max(runs[i - 1][1], runs[i][1]); runs.splice(i, 1); } else i++;

const probe = await new Promise<string>((ok) => { let s = ''; const p = spawn(ffmpeg, ['-hide_banner', '-i', video]); p.stderr.on('data', (d) => (s += d)); p.on('close', () => ok(s)); });
const fps = +/([\d.]+) fps/.exec(probe)![1], lag = Math.max(1, Math.round(fps / 30)); let [, W, H] = /Video:.*?\b(\d{3,4})x(\d{3,4})\b/.exec(probe)!.map(Number); if (/rotation of -?90/.test(probe)) [W, H] = [H, W];
const pick = runs.map(([a, b]) => `between(n,${a},${b})`).join('+');
const ff = spawn(ffmpeg, ['-v', 'error', '-threads', '1', '-i', video, '-vf', `select='${pick}'`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { stdio: ['ignore', 'pipe', 'inherit'] });
const size = W * H * 3; let parts: Buffer[] = [], have = 0;
async function* pictures() { for await (const d of ff.stdout) { parts.push(d as Buffer); have += (d as Buffer).length; while (have >= size) { const all = Buffer.concat(parts); yield new BytesPicture(all.subarray(0, size), W, H, 3); parts = [all.subarray(size)]; have -= size; } } }

const at: Record<number, [number, number]> = {}, heights: Array<[number, number, number]> = [], t0 = Date.now(); let n = 0, r = 0, pics: BytesPicture[] = [];
const handOff = (track: ReturnType<typeof playerTrack>, near: Mark[], a: number) => (track ? Math.max(0, ...near.map((d) => { const c = track.at(d.frame - a); return Math.hypot(d.p![0][0] - c.x, d.p![0][1] - c.y) / track.h; })) : 99);
async function follow(tapped: { x: number; y: number } | null) {
  const f = new PlayerFollower(new PlayerFinder(tf, net), { fps, tapped });
  for (let i = 0; i < pics.length; i++) { const g = (k: number) => pics[Math.min(pics.length - 1, Math.max(0, k))]; await f.step([g(i - lag), g(i), g(i + lag)] as Three); }
  const { xy, sure } = f.join(), seen = pics.map((_, i) => playerOf(i, JOINTS.flatMap((name, j) => { const o = i * 17 + j; return sure[o] > 0 ? [{ name, x: xy[2 * o], y: xy[2 * o + 1], score: sure[o] }] : []; })));
  return { seen: seen.filter(Boolean).length, track: playerTrack(seen) };
}
async function stretch([a]: [number, number]) {
  const near = marks.filter((d) => d.p && d.frame >= a && d.frame < a + pics.length); let q = await follow(null), far = handOff(q.track, near, a), again = 0;
  // Two players in the picture and the other one was followed: look again beside the marked racket hand.
  for (const dx of [0.25, -0.25]) if (far > 1 && near.length) { again++; const m = near[0], z = await follow({ x: m.p![0][0] + dx * m.h, y: m.p![0][1] }), d = handOff(z.track, near, a); if (d < far) { q = z; far = d; } }
  const ok = !!q.track && far <= 1; // a serve reaches 0.8; somebody else was above 2
  console.log(`${clip} from ${a}: ${pics.length} pictures, player seen in ${q.seen}, height ${q.track?.h.toFixed(0)} (marks say ${near[0]?.h}), hand at most ${far.toFixed(2)} heights from the middle${again ? `, looked again ${again}x` : ''}${ok ? '' : ' -> LEFT OUT'}, ${((Date.now() - t0) / ++n / 1000).toFixed(1)} s per stretch`);
  if (ok) { heights.push([a, a + pics.length - 1, +q.track!.h.toFixed(1)]); pics.forEach((_, i) => { const c = q.track!.at(i); at[a + i] = [Math.round(c.x), Math.round(c.y)]; }); }
}
for await (const p of pictures()) { pics.push(p); if (pics.length === runs[r][1] - runs[r][0] + 1) { await stretch(runs[r++]); pics = []; } }
if (pics.length) await stretch(runs[r]); // the video ends inside the last stretch
writeFileSync(out, JSON.stringify({ clip, w: W, h: H, fps, heights, at })); console.log(clip, 'done', Object.keys(at).length, 'pictures');
