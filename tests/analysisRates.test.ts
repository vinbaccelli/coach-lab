import test from 'node:test';
import assert from 'node:assert/strict';
import { analysisRates } from '../lib/analytics/runAnalysis';

test('AI Analytics speed choice: the chosen speed is read first, only slower ones follow', () => {
  assert.deepEqual(analysisRates(0.5), [0.5, 0.25, 0.15, 0.1]);
  assert.deepEqual(analysisRates(0.25), [0.25, 0.15, 0.1]);
  assert.deepEqual(analysisRates(0.1), [0.1]);
  assert.deepEqual(analysisRates(), [0.25, 0.15, 0.1], 'default unchanged');
  assert.deepEqual(analysisRates(0.05), [0.1], 'never below the slowest the browser accepts');
});
