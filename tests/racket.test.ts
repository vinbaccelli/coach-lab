// Our own racket model in the browser code (lib/racket) gives the same numbers as the trained PyTorch model and its joining over time.
// The fixture (ml/racket/export_web.py fixture) is a made-up picture: a stick man and a drawn racket, nobody's recording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import { readRacketModel, RacketNet } from '@/lib/racket/net';
import { joinRacket, NET_IN, pictureCandidates, places, VIEW, windowAt, ZOOM, type Cand, type V2 } from '@/lib/racket/join';

const fx = JSON.parse(readFileSync('tests/fixtures/racketParity.json', 'utf8'));
const file = readFileSync('public/models/racket/racket-v1.bin');
const model = readRacketModel(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer);
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} instead of ${b}`);

test('racket model: TensorFlow.js = PyTorch from the picture to the joined racket', async () => {
  await tf.setBackend('cpu');
  const wide = new RacketNet(tf, model.nets.wide), zoom = new RacketNet(tf, model.nets.zoom);
  const raw = new Uint8Array(gunzipSync(Buffer.from(fx.bgrGz, 'base64'))), one = fx.size * fx.size * 3;
  const frames = Array.from({ length: fx.n }, (_, i) => ({ img: tf.tensor4d(Float32Array.from(raw.subarray(i * one, (i + 1) * one)), [1, fx.size, fx.size, 3]), g: 1, ox: 0, oy: 0 }));
  const five = (i: number) => [-3, -1, 0, 1, 3].map((d) => frames[Math.min(fx.n - 1, Math.max(0, i + d))]);
  const cs: Cand[][] = [];
  for (const i of [2, 3, 4, 5]) { // four pictures are enough here: the plain CPU code is slow
    const mid = fx.centres[i] as V2, win = windowAt(mid[0], mid[1], VIEW * fx.h), [maps] = await wide.look(five(i), [win]);
    const at = places(maps, win, fx.h, mid, model.ratio);
    assert.equal(at.length, fx.places[i].length);
    at.forEach((p, k) => p.forEach((v, c) => near(v, fx.places[i][k][c], 0.02, `picture ${i} place ${k}`)));
    const wins = at.map((p) => windowAt(p[0], p[1], ZOOM * fx.h)), z = await zoom.look(five(i), wins);
    const list = pictureCandidates(z.map((m, k) => ({ maps: m, win: wins[k] })), { maps, win }, mid, fx.h, model.ratio), f = fx.first[i];
    near(list[0].u, f[0], 0.02, `picture ${i} score`);
    list[0].q.flat().forEach((v, c) => near(v, f[1 + c], 0.02, `picture ${i} place of the racket`));
    list[0].v.forEach((v, c) => near(v, f[9 + c], 0.005, `picture ${i} belief`));
    cs.push(list);
  }
  assert.ok(joinRacket(cs, fx.h, [2, 3, 4, 5], model.ratio).every((r) => r?.length === 4));
});

test('racket model: both networks on one input, number by number', async () => {
  await tf.setBackend('cpu');
  const raw = new Uint8Array(gunzipSync(Buffer.from(fx.bgrGz, 'base64'))), S = fx.size, one = S * S * 3, w = windowAt(fx.centres[4][0], fx.centres[4][1], VIEW * fx.h), Z = NET_IN;
  const x = new Float32Array(Z * Z * 15);
  [-3, -1, 0, 1, 3].forEach((d, f) => {
    const g = raw.subarray((4 + d) * one, (5 + d) * one);
    for (let y = 0; y < 2 * Z; y++) for (let h = 0; h < 2 * Z; h++) {
      const px = (h - w.bx) / w.a, py = (y - w.by) / w.a;
      if (px < 0 || py < 0 || px > S - 1 || py > S - 1) continue;
      const i = Math.min(S - 2, Math.floor(py)), j = Math.min(S - 2, Math.floor(px)), a = py - i, b = px - j, o = ((y >> 1) * Z + (h >> 1)) * 15 + f * 3;
      for (let c = 0; c < 3; c++) x[o + c] += 0.25 * ((1 - a) * ((1 - b) * g[(i * S + j) * 3 + c] + b * g[(i * S + j + 1) * 3 + c]) + a * ((1 - b) * g[((i + 1) * S + j) * 3 + c] + b * g[((i + 1) * S + j + 1) * 3 + c]));
    }
  });
  for (let i = 0; i < x.length; i++) x[i] = x[i] / 64 - 2;
  for (const name of ['wide', 'zoom'] as const) {
    const z = await new RacketNet(tf, model.nets[name]).logits(tf.tensor4d(x, [1, Z, Z, 15])).data();
    let worst = 0;
    fx.raw[name].every97.forEach((v: number, i: number) => { worst = Math.max(worst, Math.abs(v - z[i * 97])); });
    assert.ok(worst < 2e-3, `${name}: largest difference ${worst}`);
  }
});

test('racket joining: the same path, holes and certainties as join.py', () => {
  const cs = fx.path.cs.map((c: Array<[number, V2[], number[]]>) => c.map(([u, q, v]) => ({ u, q, v }))) as Cand[][];
  const out = joinRacket(cs, fx.h, cs.map((_, i) => i), model.ratio);
  out.forEach((r, i) => {
    const want = fx.path.out[i] as Array<Array<number | null>>;
    if (want[0][0] === null) { assert.equal(r, null, `picture ${i} must stay empty`); return; }
    assert.ok(r, `picture ${i} is missing`);
    r.forEach((p, k) => { near(p.x, want[k][0]!, 1e-3, `picture ${i}`); near(p.y, want[k][1]!, 1e-3, `picture ${i}`); near(p.c, want[k][2]!, 1e-4, `picture ${i} certainty`); });
  });
  assert.ok(out.some((r) => r === null), 'the long hole stays a hole');
  assert.deepEqual(joinRacket(cs.map(() => []), fx.h, cs.map((_, i) => i), model.ratio), cs.map(() => null));
});
