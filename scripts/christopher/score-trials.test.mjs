import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreTrials } from './score-trials.mjs';

const input = trials => ({ build: 'test-build', device: 'test-device', browser: 'test-browser',
  configuration: 'test-config', phase: 'validation', trials });

test('NFR-01/07/08: denominators use ground truth, UNKNOWN refuses, latency uses every observation', () => {
  const result = scoreTrials(input([
    { id: 'a', expected: 'DENY', observed: 'ALLOW', latencyMs: 10 },
    { id: 'b', expected: 'DENY', observed: 'UNKNOWN', latencyMs: 10 },
    { id: 'c', expected: 'ALLOW', observed: 'UNKNOWN', latencyMs: 2500 },
    { id: 'd', expected: 'ALLOW', observed: 'ALLOW', latencyMs: 20, restoreMs: 4000 },
  ]));
  assert.equal(result.falseAccept.percent, 50);
  assert.equal(result.falseReject.percent, 50);
  assert.equal(result.withinTwoSeconds.percent, 75);
  assert.equal(result.restoredWithinFiveSeconds.percent, 100);
});

test('NFR-07/08: no samples cannot be reported as passing', () => {
  const result = scoreTrials(input([]));
  assert.equal(result.falseAccept.percent, null);
  assert.equal(result.observedTargets.falseAcceptAtMostOnePercent, null);
});

test('NFR-07/08: invalid and duplicated observations fail instead of inflating sample size', () => {
  const trial = { id: 'a', expected: 'DENY', observed: 'ALLOW', latencyMs: 10 };
  assert.throws(() => scoreTrials(input([trial, trial])), /duplicate/);
  assert.throws(() => scoreTrials(input([{ ...trial, latencyMs: -1 }])), /invalid/);
  assert.throws(() => scoreTrials(input([{ ...trial, observed: 'PASS' }])), /invalid/);
});
