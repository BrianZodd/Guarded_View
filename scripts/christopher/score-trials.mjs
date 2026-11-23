import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { SITUATIONS, summarize } from '../../packages/web/src/ss3/measureReport.ts';

function fraction(numerator, denominator) {
  return { numerator, denominator, percent: denominator ? 100 * numerator / denominator : null };
}

/** NFR-01/07/08: summarize measured trials, without inventing missing observations. */
export function scoreTrials(input) {
  if (input?.schema !== undefined) {
    if (input.schema !== 'guarded-view-measure/1') throw new Error('unsupported measurement schema');
    return scoreMeasurement(input);
  }
  if (!input || !Array.isArray(input.trials) || !['calibration', 'validation'].includes(input.phase)) {
    throw new Error('expected phase (calibration/validation) and trials array');
  }
  for (const field of ['build', 'device', 'browser', 'configuration']) {
    if (typeof input[field] !== 'string' || !input[field].trim()) throw new Error(`missing ${field}`);
  }
  const ids = new Set();
  for (const trial of input.trials) {
    if (!trial || typeof trial.id !== 'string' || !trial.id || ids.has(trial.id)
        || !['ALLOW', 'DENY'].includes(trial.expected) || !['ALLOW', 'DENY', 'UNKNOWN'].includes(trial.observed)
        || (trial.errored !== undefined && typeof trial.errored !== 'boolean')
        || (trial.errored === true && trial.observed !== 'UNKNOWN')
        || !Number.isFinite(trial.latencyMs) || trial.latencyMs < 0
        || (trial.restoreMs !== undefined && (!Number.isFinite(trial.restoreMs) || trial.restoreMs < 0))) {
      throw new Error('invalid or duplicate trial; record ground truth, observed decision and nonnegative timings');
    }
    ids.add(trial.id);
  }
  const allowed = input.trials.filter(t => t.expected === 'ALLOW');
  const denied = input.trials.filter(t => t.expected === 'DENY');
  const restored = input.trials.filter(t => t.restoreMs !== undefined);
  const falseAccept = fraction(denied.filter(t => t.observed === 'ALLOW').length, denied.length);
  // UNKNOWN must conceal and therefore counts as a refusal in a legitimate situation.
  const falseReject = fraction(allowed.filter(t => t.observed !== 'ALLOW').length, allowed.length);
  const withinTwoSeconds = fraction(input.trials.filter(t => t.errored !== true && t.latencyMs <= 2000).length, input.trials.length);
  const restoredWithinFiveSeconds = fraction(restored.filter(t => t.restoreMs <= 5000).length, restored.length);
  return {
    build: input.build, device: input.device, browser: input.browser, configuration: input.configuration, phase: input.phase,
    trialCount: input.trials.length, falseAccept, falseReject, withinTwoSeconds, restoredWithinFiveSeconds,
    observedTargets: {
      falseAcceptAtMostOnePercent: falseAccept.percent === null ? null : falseAccept.percent <= 1,
      falseRejectAtMostFivePercent: falseReject.percent === null ? null : falseReject.percent <= 5,
      decisionsWithinTwoSecondsAtLeast95Percent: withinTwoSeconds.percent === null ? null : withinTwoSeconds.percent >= 95,
    },
    note: 'Legacy trials: false accept pools all DENY situations, not the NFR-07 unauthorized-viewer population; latency covers supplied trials only. Observed rates only, not statistical proof or project sign-off. Empty categories are unmeasured. Use held-out validation trials after tuning; record sample sizes and test conditions.',
  };
}

/** Recompute native exports from ticks, never trust the saved summary or lossy trials projection. */
function scoreMeasurement(input) {
  for (const field of ['build', 'device', 'browser', 'configuration']) {
    if (typeof input[field] !== 'string' || !input[field].trim()) throw new Error(`missing ${field}`);
  }
  if (!['calibration', 'validation'].includes(input.phase) || !Array.isArray(input.ticks)) {
    throw new Error('expected phase and ticks array');
  }
  const ids = new Set();
  const finite = value => Number.isFinite(value) && value >= 0;
  const nullable = value => value === null || finite(value);
  const expected = Object.fromEntries(SITUATIONS.map(s => [s.id, s.expected]));
  for (const tick of input.ticks) {
    if (!tick || !Number.isSafeInteger(tick.n) || tick.n < 1 || ids.has(tick.n)
        || !Object.hasOwn(expected, tick.situation)
        || (tick.expected !== expected[tick.situation] && !(tick.situation === 'phone_pointed' && tick.expected === null))
        || !['ALLOW', 'DENY', 'UNKNOWN'].includes(tick.observed)
        || (tick.error !== null && typeof tick.error !== 'string')
        || (tick.error !== null && tick.observed !== 'UNKNOWN')
        || typeof tick.allow !== 'boolean' || tick.allow !== (tick.observed === 'ALLOW')
        || !finite(tick.assessMs) || !finite(tick.decisionMs)
        || !['inferenceMs', 'gapMs', 'concealMs', 'changeToConcealMs', 'changeToRestoreMs'].every(k => nullable(tick[k]))) {
      throw new Error('invalid or duplicate measurement tick');
    }
    ids.add(tick.n);
  }
  const summary = summarize(input.ticks);
  const target = (rate, limit, atLeast = false) => rate.percent === null ? null
    : atLeast ? rate.percent >= limit : rate.percent <= limit;
  return {
    schema: input.schema, build: input.build, device: input.device, browser: input.browser,
    configuration: input.configuration, phase: input.phase, tickCount: input.ticks.length,
    summary,
    observedTargets: {
      falseAcceptAtMostOnePercent: target(summary.confusion.falseAccept, 1),
      falseRejectAtMostFivePercent: target(summary.confusion.falseReject, 5),
      decisionsWithinTwoSecondsAtLeast95Percent: target(summary.decisionsWithin2s, 95, true),
    },
    note: 'Recomputed from all ticks using the measurement screen counting rule. Empty categories are unmeasured. Calibration is not held-out validation. Observed rates are not statistical proof, physical-device verification or sponsor sign-off. Restore times exclude key release and rendering.',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv[2]) throw new Error('usage: node scripts/christopher/score-trials.mjs /path/to/trials.json');
    console.log(JSON.stringify(scoreTrials(JSON.parse(await readFile(process.argv[2], 'utf8'))), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
