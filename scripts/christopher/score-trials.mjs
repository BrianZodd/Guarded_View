import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

function fraction(numerator, denominator) {
  return { numerator, denominator, percent: denominator ? 100 * numerator / denominator : null };
}

/** NFR-01/07/08: summarize measured trials, without inventing missing observations. */
export function scoreTrials(input) {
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
  const withinTwoSeconds = fraction(input.trials.filter(t => t.latencyMs <= 2000).length, input.trials.length);
  const restoredWithinFiveSeconds = fraction(restored.filter(t => t.restoreMs <= 5000).length, restored.length);
  return {
    build: input.build, device: input.device, browser: input.browser, configuration: input.configuration, phase: input.phase,
    trialCount: input.trials.length, falseAccept, falseReject, withinTwoSeconds, restoredWithinFiveSeconds,
    observedTargets: {
      falseAcceptAtMostOnePercent: falseAccept.percent === null ? null : falseAccept.percent <= 1,
      falseRejectAtMostFivePercent: falseReject.percent === null ? null : falseReject.percent <= 5,
      decisionsWithinTwoSecondsAtLeast95Percent: withinTwoSeconds.percent === null ? null : withinTwoSeconds.percent >= 95,
    },
    note: 'Observed rates only, not statistical proof or project sign-off. Empty categories are unmeasured. Use held-out validation trials after tuning; record sample sizes and test conditions.',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv[2]) throw new Error('usage: node scripts/christopher/score-trials.mjs /path/to/trials.json');
    console.log(JSON.stringify(scoreTrials(JSON.parse(await readFile(process.argv[2], 'utf8'))), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
