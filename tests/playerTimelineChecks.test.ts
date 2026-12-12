// The player timeline now says WHICH checks were marked, with the answer and the coach's comment, and the coach can add
// checks of their own (lib/players/changes.ts, lib/players/blueprint.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeBlueprintChange } from '../lib/players/changes';
import {
  EMPTY_BLUEPRINT, MAX_CUSTOM_PER_STROKE, STROKE_KEYS, addCustomCheck, checkpointsFor, removeCustomCheck, sanitizeBlueprint, setCheck, setChoice, sheetChecks, variantsFor,
} from '../lib/players/blueprint';

const c0 = checkpointsFor('forehand')[0];
const c1 = checkpointsFor('forehand')[1];
const cf = checkpointsFor('forehand').find((c) => c.answers.some((a) => a.fault))!;
const fault = cf.answers.find((a) => a.fault)!.label;

test('a marked check is on the timeline with its name, its answer and the comment', () => {
  const marked = setCheck(EMPTY_BLUEPRINT, 'forehand', cf.id, fault, 'wrist too loose at contact', '2026-12-12');
  const s = summarizeBlueprintChange(EMPTY_BLUEPRINT, marked)!;
  assert.equal(s.title, 'Fundamentals check updated', 'a check-only save is not called "Blueprint updated"');
  assert.match(s.body, /^Forehand · /);
  assert.ok(s.body.includes(fault), s.body);
  assert.ok(s.body.includes('“wrist too loose at contact”'), s.body);
  assert.ok(!/checks? marked or changed/.test(s.body), 'no more bare counts');
});

test('every check marked in one save gets its own line', () => {
  let bp = setCheck(EMPTY_BLUEPRINT, 'forehand', c0.id, c0.answers[0].label, 'a', '2026-12-12');
  bp = setCheck(bp, 'forehand', c1.id, c1.answers[0].label, 'b', '2026-12-12');
  const lines = summarizeBlueprintChange(EMPTY_BLUEPRINT, bp)!.body.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes('“a”') && lines[1].includes('“b”'));
});

test('changing the answer says what it was; changing only the comment is stamped; removing a mark says so', () => {
  const a = setCheck(EMPTY_BLUEPRINT, 'forehand', cf.id, cf.answers.find((x) => !x.fault)!.label, '', '2026-12-12');
  const b = setCheck(a, 'forehand', cf.id, fault, '', '2026-12-13');
  assert.ok(summarizeBlueprintChange(a, b)!.body.includes(`(was ${cf.answers.find((x) => !x.fault)!.label})`));
  const c = setCheck(b, 'forehand', cf.id, fault, 'new comment', '2026-12-13');
  assert.ok(summarizeBlueprintChange(b, c)!.body.includes('“new comment”'));
  const d = setCheck(c, 'forehand', cf.id, '', '', '2026-12-13');
  assert.match(summarizeBlueprintChange(c, d)!.body, /mark removed/);
});

test('a save that changes a choice AND a check is titled for both; a choice alone is still "Blueprint updated"', () => {
  const g = variantsFor('forehand')[0];
  const withChoice = setChoice(EMPTY_BLUEPRINT, 'forehand', g.id, { option: g.options[0].id });
  assert.equal(summarizeBlueprintChange(EMPTY_BLUEPRINT, withChoice)!.title, 'Blueprint updated');
  const both = setCheck(withChoice, 'forehand', c0.id, c0.answers[0].label, '', '2026-12-12');
  assert.equal(summarizeBlueprintChange(EMPTY_BLUEPRINT, both)!.title, 'Blueprint and fundamentals check updated');
});

test('a long comment is shortened in the line, and a big save is capped with a "…and N more" line', () => {
  const long = 'x'.repeat(500);
  const marked = setCheck(EMPTY_BLUEPRINT, 'forehand', c0.id, c0.answers[0].label, long, '2026-12-12');
  assert.ok(summarizeBlueprintChange(EMPTY_BLUEPRINT, marked)!.body.length < 400);
  let bp = EMPTY_BLUEPRINT;
  for (const stroke of STROKE_KEYS) for (const c of checkpointsFor(stroke)) bp = setCheck(bp, stroke, c.id, c.answers[0].label, '', '2026-12-12');
  const lines = summarizeBlueprintChange(EMPTY_BLUEPRINT, bp)!.body.split('\n');
  assert.ok(lines.length <= 31);
  if (lines.length === 31) assert.match(lines[30], /^…and \d+ more$/);
});

test('your own checks: added, answered, commented, removed: each shows on the timeline; the book checks are untouched', () => {
  const withOne = addCustomCheck(EMPTY_BLUEPRINT, 'forehand', '  Keeps the head still   through contact ');
  assert.equal(withOne.custom?.forehand?.length, 1);
  const custom = withOne.custom!.forehand![0];
  assert.equal(custom.text, 'Keeps the head still through contact');
  assert.ok(sheetChecks('forehand', withOne).some((c) => c.id === custom.id && c.kind === 'custom'));
  assert.equal(sheetChecks('serve', withOne).some((c) => c.kind === 'custom'), false, 'only on its own stroke');
  assert.match(summarizeBlueprintChange(EMPTY_BLUEPRINT, withOne)!.body, /your own check added — “Keeps the head still through contact”/);

  const answered = setCheck(withOne, 'forehand', custom.id, 'Needs work', 'drops it on the open stance', '2026-12-12');
  const s = summarizeBlueprintChange(withOne, answered)!;
  assert.equal(s.title, 'Fundamentals check updated');
  assert.ok(s.body.includes('Needs work') && s.body.includes('“drops it on the open stance”'), s.body);

  const removed = removeCustomCheck(answered, 'forehand', custom.id);
  assert.equal(removed.custom, undefined);
  assert.equal(removed.checks.forehand?.[custom.id], undefined, 'its mark goes with it');
  const r = summarizeBlueprintChange(answered, removed)!;
  assert.match(r.body, /your own check removed/);
  assert.ok(!/mark removed/.test(r.body), 'not also reported as a removed mark');
});

test('your own checks: empty text and too many are refused; the database copy is cleaned', () => {
  assert.equal(addCustomCheck(EMPTY_BLUEPRINT, 'forehand', '   '), EMPTY_BLUEPRINT);
  let bp = EMPTY_BLUEPRINT;
  for (let i = 0; i < MAX_CUSTOM_PER_STROKE + 5; i++) bp = addCustomCheck(bp, 'serve', `check ${i}`);
  assert.equal(bp.custom?.serve?.length, MAX_CUSTOM_PER_STROKE);
  const clean = sanitizeBlueprint({ custom: { forehand: [{ id: 'custom.abc123', text: ' ok ' }, { id: 'bad id', text: 'x' }, { id: 'custom.abc123', text: 'dup' }, { id: 'custom.zzzz99', text: '' }], bogus: [{ id: 'custom.q1w2e3', text: 'x' }] }, checks: { forehand: { 'custom.abc123': { answer: 'OK', note: 'n', date: '2026-12-12' }, 'custom.missing': { answer: 'OK', note: '', date: '2026-12-12' } } } });
  assert.deepEqual(clean.custom, { forehand: [{ id: 'custom.abc123', text: 'ok' }] });
  assert.equal(clean.checks.forehand?.['custom.abc123']?.note, 'n', 'a mark on a custom check survives the round trip');
  assert.equal(clean.checks.forehand?.['custom.missing'], undefined, 'a mark on a check that does not exist is dropped');
  assert.equal(sanitizeBlueprint({}).custom, undefined, 'no custom key when there are none');
});
