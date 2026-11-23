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

// The actual browser exporter is used here so its schema cannot silently diverge from the CLI.
const { toJson, summarize } = await import('../../packages/web/src/ss3/measureReport.ts');
const tick = (n, over = {}) => ({
  n, situation: 'one_viewer', expected: 'ALLOW', startMs: n * 2000, gapMs: null,
  cameraStatus: 'ok', faceCount: 1, faceScores: [0.9], objects: null,
  inferenceMs: 10, assessMs: 20, decisionMs: 25, allow: true, observed: 'ALLOW',
  unmet: [], state: 'VISIBLE', concealMs: null, changeToConcealMs: null,
  changeToRestoreMs: null, error: null, ...over,
});
const exported = ticks => JSON.parse(toJson(input([]), ticks, '2026-11-15T00:00:00Z'));

test('NFR-01/07/08: CLI matches browser export, including settling, failed ticks and separate refusal populations', () => {
  const ticks = [
    tick(1, { situation: 'two_people', expected: 'DENY' }),
    tick(2, { situation: 'two_people', expected: 'DENY', allow: false, observed: 'DENY' }),
    tick(3, { error: 'sensor failed', allow: false, observed: 'UNKNOWN' }),
    tick(4, { situation: 'settling', expected: null, decisionMs: 2500 }),
    tick(5, { situation: 'two_people', expected: 'DENY', error: 'sensor failed', allow: false, observed: 'UNKNOWN' }),
    tick(6, { situation: 'phone_pointed', expected: 'DENY', allow: false, observed: 'DENY' }),
    ...Array.from({ length: 98 }, (_, i) => tick(i + 7, { situation: 'nobody', expected: 'DENY', allow: false, observed: 'DENY' })),
  ];
  const data = exported(ticks);
  data.summary = { forged: true };
  data.trials = []; // Neither cached derivative is authoritative.
  const result = scoreTrials(data);
  assert.deepEqual(result.summary, summarize(ticks));
  assert.equal(result.summary.confusion.falseAccept.percent, 50);
  assert.equal(result.summary.confusion.falseReject.percent, 100);
  assert.equal(result.summary.decisionsWithin2s.numerator, 101);
  assert.equal(result.summary.decisionsWithin2s.denominator, 104);
  assert.equal(result.observedTargets.falseAcceptAtMostOnePercent, false);
});

test('NFR-01/07: empty or unlabelled native exports never imply measured accuracy', () => {
  const empty = scoreTrials(exported([]));
  assert.deepEqual(Object.values(empty.observedTargets), [null, null, null]);
  const settling = scoreTrials(exported([tick(1, { situation: 'settling', expected: null })]));
  assert.equal(settling.observedTargets.falseAcceptAtMostOnePercent, null);
  assert.equal(settling.observedTargets.falseRejectAtMostFivePercent, null);
});

test('NFR-01/07/08: corrupted ticks and unsupported schemas fail instead of producing evidence', () => {
  for (const over of [{ n: 0 }, { decisionMs: -1 }, { assessMs: NaN }, { gapMs: Infinity },
    { situation: 'unknown' }, { expected: 'DENY' }, { observed: 'PASS' },
    { error: 'failure' }, { allow: false }, { changeToRestoreMs: -1 }]) {
    assert.throws(() => scoreTrials({ ...exported([]), ticks: [tick(1, over)] }), /invalid/);
  }
  assert.throws(() => scoreTrials({ ...exported([]), ticks: [tick(1), tick(1)] }), /duplicate/);
  assert.throws(() => scoreTrials({ ...exported([]), schema: 'guarded-view-measure/2' }), /unsupported/);
});

test('NFR-01: a fast failed legacy trial is not a decision within two seconds', () => {
  const result = scoreTrials(input([{ id: 'fail', expected: 'ALLOW', observed: 'UNKNOWN', errored: true, latencyMs: 10 }]));
  assert.equal(result.withinTwoSeconds.percent, 0);
  assert.equal(result.falseReject.percent, 100);
});
