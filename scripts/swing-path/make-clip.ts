/**
 * Makes the made-up clip for trying "Auto swing path" on a development server (needs ffmpeg with VP9):
 *   npx tsx scripts/swing-path/make-clip.ts /tmp/swing.webm
 *   NEXT_PUBLIC_AUTO_SWING_PATH=demo npm run dev
 * The drawn racket head moves by the same function the fake detector uses (lib/swingPath/fakeSource.ts), so a right path lies on it.
 */
import { spawn } from 'node:child_process';
import { FAKE_CLIP, fakeHeadAt } from '../../lib/swingPath/fakeSource';

const out = process.argv[2];
if (!out) { console.error('Usage: npx tsx scripts/swing-path/make-clip.ts <file.webm>'); process.exit(1); }

const { width: W, height: H, fps, duration } = FAKE_CLIP;
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(fps), '-i', '-',
  '-c:v', 'libvpx-vp9', '-b:v', '2M', '-g', '15', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', out], { stdio: ['pipe', 'inherit', 'inherit'] });

const field = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H; i++) { const far = i / W < H * 0.4; field[i * 3] = far ? 120 : 60; field[i * 3 + 1] = far ? 150 : 110; field[i * 3 + 2] = far ? 170 : 150; }

function blob(px: Buffer, x: number, y: number, r: number, c: [number, number, number], hole = 0): void {
  for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(H - 1, y + r); j++) for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(W - 1, x + r); i++) {
    const d = Math.hypot(i - x, j - y);
    if (d <= r && d >= hole) { const o = (j * W + i) * 3; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; }
  }
}
function limb(px: Buffer, ax: number, ay: number, bx: number, by: number, r: number, c: [number, number, number]): void {
  const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 4) || 1;
  for (let k = 0; k <= n; k++) blob(px, ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, r, c);
}

async function main(): Promise<void> {
  for (let f = 0; f < Math.round(duration * fps); f++) {
    const px = Buffer.from(field), h = fakeHeadAt(f / fps), x = h.x * W, y = h.y * H;
    const body: [number, number, number] = [235, 235, 235];
    blob(px, W * 0.5, H * 0.36, 34, body);
    limb(px, W * 0.5, H * 0.41, W * 0.5, H * 0.58, 30, body);
    limb(px, W * 0.49, H * 0.58, W * 0.43, H * 0.78, 16, body);
    limb(px, W * 0.51, H * 0.58, W * 0.57, H * 0.78, 16, body);
    limb(px, W * 0.5, H * 0.45, x, y, 6, [40, 40, 40]);
    blob(px, x, y, 34, [250, 220, 40], 24);
    if (!ff.stdin.write(px)) await new Promise<void>((r) => ff.stdin.once('drain', () => r()));
  }
  ff.stdin.end();
}
void main();
ff.on('close', (code) => process.exit(code ?? 1));
