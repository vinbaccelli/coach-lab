// The calmer handle end of the joined racket (joinRacket's `calm`): the same numbers as the measured join of ml/racket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { joinRacket, type Cand, type V2 } from '@/lib/racket/join';

type R = number[][];
const f = JSON.parse(readFileSync(new URL('./fixtures/racketCalm.json', import.meta.url), 'utf8')) as { pictures: Array<{ frame: number; height: number; picked: R | null; joined: R }>; expected: R[] };
const cs = f.pictures.map(({ picked }): Cand[] => (picked ? [{ u: 0, q: picked.map((p): V2 => [p[0], p[1]]), v: picked.map((p) => p[2]) }] : []));
const at = f.pictures.map((p) => p.frame), j0 = f.pictures[0].joined;
const ratio = j0.map((p) => Math.hypot(p[0] - j0[0][0], p[1] - j0[0][1]) / Math.hypot(j0[3][0] - j0[0][0], j0[3][1] - j0[0][1]));
const join = (calm: boolean) => joinRacket(cs, f.pictures[0].height, at, ratio, calm);
function same(got: ReturnType<typeof join>, want: R[]) {
  got.forEach((r, i) => { assert.ok(r, `${i}`); r.forEach((p, k) => [p.x, p.y, p.c].forEach((v, m) => assert.ok(Math.abs(v - want[i][k][m]) < (m < 2 ? 0.05 : 0.005), `${i}/${k}/${m}: ${v} ${want[i][k][m]}`))); });
}

test('without calm the join is the one from before', () => same(join(false), f.pictures.map((p) => p.joined)));
test('with calm it is the measured one', () => same(join(true), f.expected));
test('calm moves the whole racket: length and direction stay', () => {
  const a = join(false), b = join(true);
  a.forEach((r, i) => { const s = b[i]!; assert.ok(Math.abs(r![3].x - r![0].x - (s[3].x - s[0].x)) < 1e-9 && Math.abs(r![3].y - r![0].y - (s[3].y - s[0].y)) < 1e-9); });
});
