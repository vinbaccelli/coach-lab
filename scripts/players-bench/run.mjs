#!/usr/bin/env node
// The 'both players' benchmark: runs the app's code in Chromium over made-up scenes (scenes.py) and stores every skeleton it would draw.
//   node scripts/players-bench/run.mjs <data dir> <out name> <full|heavy> <scene> ...      then: python3 scripts/players-bench/report.py <data dir> <out name>
// APP=<folder of another version of the app> compares versions. Needs ffmpeg and a Playwright with its Chromium.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), app = resolve(process.env.APP ?? `${here}/../..`) + '/', rq = createRequire(app + 'package.json');
const { chromium } = (() => { try { return rq('playwright'); } catch { return createRequire('/')('playwright'); } })();
const [dir, out, model, ...scenes] = process.argv.slice(2), D = resolve(dir) + '/', META = JSON.parse(readFileSync(D + 'meta.json')), BALL = existsSync(`${resolve(dir)}/ball.json`) ? JSON.parse(readFileSync(`${resolve(dir)}/ball.json`)) : {}, big = { maxBuffer: 2 ** 31 - 1 };
mkdirSync(`${D}out/${out}`, { recursive: true });
const js = (await rq('esbuild').build({ entryPoints: [`${here}/page.mjs`], bundle: true, write: false, format: 'iife', target: 'es2022', nodePaths: [app + 'node_modules'], define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  plugins: [{ name: 'at', setup(p) { p.onResolve({ filter: /^@\// }, (a) => ({ path: ['.ts', '.tsx'].map((e) => app + a.path.slice(2) + e).find(existsSync) })); } }] })).outputFiles[0].text;
const truth = {}, T = (s) => (truth[s] ??= JSON.parse(readFileSync(`${D}scenes/${s}.truth.json`)));
let kept = ['', null];
const server = createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), [, what, scene] = u.pathname.split('/'), g = (k) => +u.searchParams.get(k);
  try {
    if (u.pathname === '/') { r.setHeader('content-type', 'text/html'); return r.end('<body><script src="/bench.js"></script>'); }
    if (u.pathname === '/bench.js') { r.setHeader('content-type', 'text/javascript'); return r.end(js); }
    if (what === 'job') {
      const s = T(scene), m = META[s.host], k = s.scale, near = m.poses.filter((p) => p.t >= s.start && p.t <= s.start + s.length).map((p) => ({ t: p.t - s.start, kps: p.kps.map((z) => ({ ...z, x: z.x * k, y: z.y * k })) }));
      return r.end(JSON.stringify({ w: s.w, h: s.h, ball: process.env.NOBALL || s.kind === 'net' || s.kind === 'back' ? [] : (BALL[s.host]?.ball.segments ?? []).flatMap((z) => z.points).filter((q) => q.t > s.start && q.t < s.start + s.length).map((q) => ({ t: q.t - s.start, x: q.x * k, y: q.y * k })), n: s.rows.length, hits: s.hits, others: m.near.map((t) => t - s.start).filter((t) => t > 0 && t < s.length), near, cal: { ...m.cal, toImage: m.cal.toImage.map((v, i) => (i < 6 ? v * k : v)), toCourt: m.cal.toCourt.map((v, i) => (i % 3 < 2 ? v / k : v)) } }));
    }
    if (what === 'pictures') {
      const key = u.pathname + g('x') + '.' + g('y');
      if (kept[0] !== key) kept = [key, execFileSync('ffmpeg', ['-v', 'error', '-i', `${D}scenes/${scene}.mp4`, '-vf', `format=rgba,crop=${g('w')}:${g('h')}:${g('x')}:${g('y')}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], big)];
      const z = g('w') * g('h') * 4; return r.end(kept[1].subarray(g('a') * z, g('b') * z));
    }
    if (what === 'still') return r.end(execFileSync('ffmpeg', ['-v', 'error', '-ss', String(g('i') / 30), '-i', `${D}scenes/${scene}.mp4`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], big));
    r.setHeader('content-type', u.pathname.endsWith('.wasm') ? 'application/wasm' : u.pathname.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
    return r.end(readFileSync(app + 'public' + u.pathname));
  } catch (e) { r.statusCode = 404; r.end(String(e)); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
for (const s of scenes) {
  const page = await browser.newPage(); page.setDefaultTimeout(0);
  try { await page.goto(`http://127.0.0.1:${server.address().port}/`); const o = await page.evaluate(([a, b]) => window.go(a, b), [s, model]); writeFileSync(`${D}out/${out}/${s}.json`, JSON.stringify(o)); console.log(s, o.error ?? `${(o.ms / 1000).toFixed(0)} s, ${o.looks} looks`); } catch (e) { console.log(s, 'FAILED', String(e).slice(0, 300)); }
  await page.close();
}
await browser.close(); server.close();
