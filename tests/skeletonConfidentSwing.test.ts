import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateTrack, INVALID_SCORE } from '../lib/skeletonValidate';

// Real pose output (heavy model, 1280x720 serve clip, first 4 s) with a fast racket-arm swing.
// The temporal-outlier check used to erase wrist/elbow joints the model was 0.7–0.96 sure of.
// Around t=3.6-3.8 the detector hops to ANOTHER person (shoulder x 565 -> 900), those frames must stay invalid.
type Row = { t: number; kps: Array<[string, number, number, number]> };
const rows: Row[] = JSON.parse(fs.readFileSync(new URL('./fixtures/racketSwingHeavy.json', import.meta.url), 'utf8'));
const raw = rows.map((r) => ({ t: r.t, kps: r.kps.map(([name, x, y, score]) => ({ name, x, y, score })) }));

const at = (out: any, t: number, name: string) => {
  const i = raw.findIndex((r) => r.t === t);
  return (out.samples[i].kps as any[]).find((k) => k.name === name).score as number;
};

test('confident racket-arm swing joints (t=1.7-1.867, 0.82-0.96 sure) are kept, not erased as temporal outliers', () => {
  const out = validateTrack(raw as any);
  for (const t of [1.7, 1.8, 1.867]) assert.ok(at(out, t, 'right_wrist') > INVALID_SCORE, `right_wrist t=${t} erased`);
});

test('frames where the detector hops to another person (shoulder jumps ~330 px, t=3.6/3.633/3.8) stay invalid', () => {
  const out = validateTrack(raw as any);
  for (const t of [3.6, 3.633, 3.8]) assert.ok(at(out, t, 'right_shoulder') <= INVALID_SCORE, `right_shoulder t=${t} kept`);
});

// Controls for the identity-hop gate: real fast movement of ONE player must not be dropped.
const body = (cx: number, cy: number) => ({ left_shoulder: [cx - 20, cy - 90], right_shoulder: [cx + 20, cy - 90], left_hip: [cx - 15, cy], right_hip: [cx + 15, cy], left_knee: [cx - 15, cy + 60], right_knee: [cx + 15, cy + 60], left_ankle: [cx - 15, cy + 120], right_ankle: [cx + 15, cy + 120] } as Record<string, [number, number]>);
const mk = (t: number, cx: number, cy: number) => ({ t, kps: Object.entries(body(cx, cy)).map(([name, [x, y]]) => ({ name, x, y, score: 0.9 })) });
const sh = (out: any, i: number) => (out.samples[i].kps as any[]).find((k) => k.name === 'right_shoulder').score as number;

test('a player sprinting at constant speed (2.5 body heights per second) is not dropped by the hop gate', () => {
  const track = Array.from({ length: 60 }, (_, i) => mk(i / 30, 100 + i * 12.5, 300));
  const out = validateTrack(track as any);
  for (let i = 0; i < track.length; i++) assert.ok(sh(out, i) > INVALID_SCORE, `frame ${i} dropped`);
});

test('three frames on a second person 400 px away in a steady clip are dropped, the player\'s frames are kept', () => {
  const track = Array.from({ length: 60 }, (_, i) => (i >= 30 && i <= 32 ? mk(i / 30, 500, 300) : mk(i / 30, 100, 300)));
  const out = validateTrack(track as any);
  for (const i of [30, 31, 32]) assert.ok(sh(out, i) <= INVALID_SCORE, `hopped frame ${i} kept`);
  for (const i of [10, 20, 29, 33, 45]) assert.ok(sh(out, i) > INVALID_SCORE, `frame ${i} dropped`);
});
