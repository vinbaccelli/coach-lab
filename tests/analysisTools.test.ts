import test from 'node:test';
import assert from 'node:assert/strict';
import { fromPicture, pictureBox, toPicture } from '@/lib/ruler/picture';
import { computeScale, measureWithScale } from '@/lib/ruler/homography';
import { parseLengthToMeters } from '@/lib/ruler/units';
import { askNote, readNumber } from '@/lib/noteValue';
import { cleanFps } from '@/lib/videoFps';
import { checkFieldChanges } from '@/lib/players/trackers';
import { validateMetricInput } from '@/lib/players/metrics';

// docs/KNOWN_ISSUES.md 172.
test('ruler: the same two points of the film give one length at every zoom, place and window size', () => {
  const views = [
    { zoom: 1, panX: 0, panY: 0, w: 1400, h: 900 },
    { zoom: 2, panX: 0, panY: 0, w: 1400, h: 900 },
    { zoom: 3, panX: -240, panY: 90, w: 1400, h: 900 },
    { zoom: 1, panX: 0, panY: 0, w: 390, h: 700 },
  ].map((v) => pictureBox(v, 1920, 1080)!);
  // Two points of the film, where they are on the screen in each view.
  const film = [{ x: 400, y: 300 }, { x: 430, y: 380 }], far = [{ x: 400, y: 300 }, { x: 460, y: 460 }];
  const scale = computeScale(toPicture(fromPicture(film[0], views[0]), views[0]), toPicture(fromPicture(film[1], views[0]), views[0]), 0.686);
  for (const b of views) {
    const [p, q] = far.map((f) => fromPicture(f, b));
    assert.ok(Math.abs(measureWithScale(scale, toPicture(p, b), toPicture(q, b)) - 1.372) < 1e-9);
  }
  // At 2x the points really are twice as far apart on the screen.
  const px = (b: (typeof views)[0]) => Math.hypot(fromPicture(film[1], b).x - fromPicture(film[0], b).x, fromPicture(film[1], b).y - fromPicture(film[0], b).y);
  assert.ok(Math.abs(px(views[1]) / px(views[0]) - 2) < 1e-9);
});
test('the picture box is the fitted film, zoomed about the middle', () => {
  assert.deepEqual(pictureBox({ zoom: 1, panX: 0, panY: 0, w: 1000, h: 1000 }, 1000, 500), { x: 0, y: 250, w: 1000 });
  assert.deepEqual(pictureBox({ zoom: 2, panX: 10, panY: 0, w: 1000, h: 1000 }, 1000, 500), { x: -490, y: 0, w: 2000 });
  assert.equal(pictureBox({ zoom: 1, panX: 0, panY: 0, w: 1000, h: 1000 }, 0, 0), null);
});
test('lengths, notes and values typed with a comma', () => {
  assert.equal(parseLengthToMeters('68,6 cm', 'cm'), parseLengthToMeters('68.6 cm', 'cm'));
  assert.equal(readNumber('1,5'), 1.5);
  assert.equal(readNumber('7 of 10'), null);
  assert.equal(readNumber(''), null);
  const r = validateMetricInput({ name: 'Weight', unit: 'kg', value: '72,5' }, '2026-01-01');
  assert.ok(r.ok && r.input.value === 72.5);
});
test('a note whose value is a word keeps the word', () => {
  const answers = (list: string[]) => () => list.shift() ?? null;
  assert.deepEqual(askNote(answers(['Speed', 'fast'])), { label: 'Speed: fast', value: 0, unit: '' });
  assert.deepEqual(askNote(answers(['Time', '1,5', 's'])), { label: 'Time', value: 1.5, unit: 's' });
  assert.deepEqual(askNote(answers(['Only text', ''])), { label: 'Only text', value: 0, unit: '' });
  assert.equal(askNote(answers([' '])), null);
});
test('frame rates from a file', () => {
  assert.equal(cleanFps(29.970029), 29.97);
  assert.equal(cleanFps(240), 240);
  assert.equal(cleanFps(0), null);
  assert.equal(cleanFps(NaN), null);
});
test('a tracker field with history keeps its unit', () => {
  const f = { id: 'a', label: 'Weight', kind: 'weight', unit: 'kg' } as never;
  assert.equal(checkFieldChanges([f], [f]), null);
  assert.match(checkFieldChanges([f], [{ ...(f as object), unit: 'lb' } as never])!, /cannot change unit/);
});
