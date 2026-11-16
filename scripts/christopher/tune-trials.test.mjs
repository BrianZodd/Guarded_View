import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tuneTrials, validateTuning } from './tune-trials.mjs';
import { toJson } from '../../packages/web/src/ss3/measureReport.ts';

function run(phase = 'calibration', face = 0.5, withPhone = false) {
  const ticks = Array.from({ length: withPhone ? 300 : 200 }, (_, i) => {
    const alone = i < 100;
    const phone = i >= 200;
    return { n: i + 1, situation: alone ? 'one_viewer' : phone ? 'phone_pointed' : 'two_people',
      expected: alone ? 'ALLOW' : 'DENY', startMs: i * 2000 + (phase === 'validation' ? 1 : 0), gapMs: null,
      cameraStatus: 'ok', faceCount: alone || phone ? 1 : 2,
      faceScores: alone || phone ? [0.9] : [0.9, 0.4], objects: withPhone ? (phone ? [{ label: 'cell phone', score: 0.4 }] : []) : null,
      inferenceMs: 10, assessMs: 20, decisionMs: 25, allow: alone, observed: alone ? 'ALLOW' : 'DENY',
      unmet: alone ? [] : ['NUM_VIEWERS'], state: alone ? 'VISIBLE' : 'CONCEALED', concealMs: null,
      changeToConcealMs: null, changeToRestoreMs: null, error: null };
  });
  return JSON.parse(toJson({ phase, build: 'test-build', device: 'synthetic-device', browser: 'test-browser',
    configuration: `NUM_VIEWERS 1${withPhone ? ' + NO_EXT_RECORDING' : ''}, face threshold ${face}, object threshold 0.5, tick 2000 ms`,
  }, ticks, '2026-11-15T00:00:00Z'));
}

test('WBS 15.2, NFR-07/08: shared-engine sweep finds weak second faces and deterministic candidate', () => {
  const result = tuneTrials(run());
  assert.deepEqual(result.recommendation, { face: 0.4, object: 0.5 });
  assert.equal(result.baseline.confusion.falseAccept.percent, 100);
  assert.equal(result.candidates.find(c => c.face === 0.4).confusion.falseAccept.percent, 0);
  assert.equal(result.candidates.find(c => c.face === 0.4).confusion.falseReject.percent, 0);
  assert.deepEqual(tuneTrials(run()), result);
});

test('NFR-07/08: missing populations, insufficient data and irreconcilable scores yield no candidate', () => {
  for (const count of [0, 99, 100, 199]) {
    const data = run(); data.ticks = data.ticks.slice(0, count);
    assert.equal(tuneTrials(data).recommendation, null);
  }
  const data = run(); data.ticks.forEach(t => { t.faceScores = [0.9]; });
  assert.equal(tuneTrials(data).recommendation, null);
});

test('NFR-21, NFR-08: errored or unusable legitimate assessments remain false rejects', () => {
  for (const failure of [{ error: 'failure', cameraStatus: 'error' }, { cameraStatus: 'obstructed' }]) {
    const data = run();
    data.ticks.slice(0, 10).forEach(t => Object.assign(t, failure, { allow: false, observed: 'UNKNOWN' }));
    const result = tuneTrials(data);
    assert.equal(result.candidates[0].confusion.falseReject.percent, 10);
    assert.equal(result.recommendation, null);
  }
});

test('NFR-07: optional recording check is swept and requires its own refusal samples', () => {
  const result = tuneTrials(run('calibration', 0.5, true));
  assert.deepEqual(result.recommendation, { face: 0.4, object: 0.4 });
  const missing = run('calibration', 0.5, true); missing.ticks = missing.ticks.slice(0, 200);
  assert.equal(tuneTrials(missing).recommendation, null);
});

test('WBS 15.2: held-out validation uses observed decisions and cannot retune', () => {
  const report = tuneTrials(run());
  const data = run('validation', 0.4);
  assert.equal(validateTuning(report, data).status, 'observed-targets-met');
  data.ticks.slice(100, 102).forEach(t => { t.allow = true; t.observed = 'ALLOW'; });
  const result = validateTuning(report, data);
  assert.equal(result.summary.confusion.falseAccept.percent, 2);
  assert.equal(result.status, 'insufficient-or-failing-validation');
  assert.deepEqual(report.recommendation, { face: 0.4, object: 0.5 });
});

test('WBS 15.2: rejects phase leakage, copied ticks, changed configurations and malformed scores', () => {
  const report = tuneTrials(run());
  assert.throws(() => tuneTrials(run('validation')), /calibration/);
  assert.throws(() => validateTuning(report, run()), /validation/);
  assert.throws(() => validateTuning(report, run('validation', 0.5)), /match/);
  const copied = run(); copied.phase = 'validation'; copied.configuration = run('validation', 0.4).configuration;
  assert.throws(() => validateTuning(report, copied), /reuses/);
  for (const field of ['build', 'browser', 'device']) {
    const data = run('validation', 0.4); data[field] = 'different';
    assert.throws(() => validateTuning(report, data), /match/);
  }
  for (const scores of [[NaN], [-0.1], [1.1], null]) {
    const data = run(); data.ticks[0].faceScores = scores;
    assert.throws(() => tuneTrials(data), /sensor/);
  }
  const data = run(); data.configuration = 'unsupported';
  assert.throws(() => tuneTrials(data), /configuration/);
});
