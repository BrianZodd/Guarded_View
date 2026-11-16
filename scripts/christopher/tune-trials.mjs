import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { evaluate, observedOf, startTally, tallyTrials } from '@guarded-view/core';
import { scoreTrials } from './score-trials.mjs';

const GRID = [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];
// Collection protocol, not an additional SRS requirement or a confidence guarantee.
const MIN_SAMPLES = 100;
const digest = ticks => createHash('sha256').update(JSON.stringify(ticks)).digest('hex');
const score = x => Number.isFinite(x) && x >= 0 && x <= 1;

function settings(run, phase) {
  if (run?.schema !== 'guarded-view-measure/1' || run.phase !== phase) {
    throw new Error(`expected a native ${phase} measurement export`);
  }
  scoreTrials(run); // Validate all decision/timing fields before replay or validation.
  for (const field of ['build', 'device', 'browser']) {
    if (run[field].trim() === 'not stated') throw new Error(`record ${field} before collecting data`);
  }
  const match = /^NUM_VIEWERS 1( \+ NO_EXT_RECORDING)?, face threshold ([\d.]+), object threshold ([\d.]+), tick 2000 ms$/.exec(run.configuration);
  if (!match || !score(Number(match[2])) || !score(Number(match[3]))) throw new Error('unsupported measurement configuration');
  for (const t of run.ticks) {
    if (!['ok', 'denied', 'absent', 'obstructed', 'stale', 'error'].includes(t.cameraStatus)
        || !Array.isArray(t.faceScores) || !t.faceScores.every(score)
        || !(t.objects === null || (Array.isArray(t.objects) && t.objects.every(o => o && typeof o.label === 'string' && score(o.score))))
        || (t.situation === 'phone_pointed' && t.expected !== (match[1] ? 'DENY' : null))) {
      throw new Error('invalid sensor scores or situation labels');
    }
  }
  return { withPhone: Boolean(match[1]), face: Number(match[2]), object: Number(match[3]) };
}

function rates(run, config) {
  const restrictions = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 },
    ...(config.withPhone ? [{ type: 'NO_EXT_RECORDING' }] : [])] };
  return tallyTrials(run.ticks.filter(t => t.expected !== null).map(t => {
    const errored = t.error !== null || t.cameraStatus === 'error';
    const sa = { at: 0, camera: {
      status: errored ? 'stale' : t.cameraStatus,
      faces: t.faceScores.map(score => ({ score, box: { x: 0, y: 0, w: 0, h: 0 } })),
      frame: { width: 0, height: 0 }, inferenceMs: 0,
    }, objects: t.objects === null ? { status: 'unavailable', detections: [] }
      : { status: 'ok', detections: t.objects } };
    const decision = evaluate(restrictions, sa, { viewerId: 'tuning', viewerTally: startTally(0),
      online: true, faceScoreThreshold: config.face, objectScoreThreshold: config.object }, 0, 0);
    return { situation: t.situation, expected: t.expected, observed: errored ? 'UNKNOWN' : observedOf(decision),
      errored, unauthorizedViewer: t.situation === 'two_people' };
  }));
}

function eligible(confusion, withPhone) {
  const fa = confusion.falseAccept;
  const fr = confusion.falseReject;
  const phone = confusion.bySituation.find(s => s.situation === 'phone_pointed')?.wrong;
  return fa.denominator >= MIN_SAMPLES && fr.denominator >= MIN_SAMPLES
    && fa.percent <= 1 && fr.percent <= 5
    // Never improve the headline by allowing another labelled refusal situation.
    && confusion.bySituation.filter(s => s.expected === 'DENY').every(s => s.wrong.percent !== null && s.wrong.percent <= 1)
    && (!withPhone || (phone?.denominator >= MIN_SAMPLES && phone.percent <= 1));
}

/** Calibration only: replay the actual engine over recorded scores. Never invent camera detections. */
export function tuneTrials(run) {
  const config = settings(run, 'calibration');
  const candidates = GRID.flatMap(face => (config.withPhone ? GRID : [config.object]).map(object => {
    const confusion = rates(run, { ...config, face, object });
    return { face, object, confusion, eligible: eligible(confusion, config.withPhone) };
  }));
  const ranked = candidates.filter(c => c.eligible).sort((a, b) =>
    a.confusion.falseAccept.percent - b.confusion.falseAccept.percent
    || a.confusion.falseReject.percent - b.confusion.falseReject.percent
    || Math.abs(a.face - 0.5) + Math.abs(a.object - 0.5) - Math.abs(b.face - 0.5) - Math.abs(b.object - 0.5)
    || a.face - b.face || a.object - b.object);
  const best = ranked[0];
  return { schema: 'guarded-view-tuning/1', source: {
    build: run.build, device: run.device, browser: run.browser, withPhone: config.withPhone,
    ticksSha256: digest(run.ticks),
  }, minimumSamplesPerPopulation: MIN_SAMPLES,
  baseline: { face: config.face, object: config.object, confusion: rates(run, config) },
  recommendation: best ? { face: best.face, object: best.object } : null,
  status: best ? 'candidate-for-validation' : 'no-eligible-candidate', candidates,
  note: 'Replay uses exported rounded scores and cannot recover detections below the detector floor (0.3) or object result cap. This is calibration, not measured validation. Collect a separate validation run with the chosen settings. Adjacent ticks are correlated; sample counts do not establish statistical confidence. Viewer defaults are unchanged.' };
}

/** Validate observed decisions at the frozen candidate, without optimizing on validation data. */
export function validateTuning(report, run) {
  const config = settings(run, 'validation');
  const chosen = report?.recommendation;
  if (report?.schema !== 'guarded-view-tuning/1' || !chosen || !score(chosen.face) || !score(chosen.object)
      || !report.source || typeof report.source.ticksSha256 !== 'string') throw new Error('expected a tuning report with a candidate');
  if (config.face !== chosen.face || config.object !== chosen.object || config.withPhone !== report.source.withPhone
      || ['build', 'device', 'browser'].some(k => run[k] !== report.source[k])) {
    throw new Error('validation build, device, browser and settings must match the chosen candidate');
  }
  if (digest(run.ticks) === report.source.ticksSha256) throw new Error('validation reuses calibration ticks');
  const summary = scoreTrials(run).summary;
  return { schema: 'guarded-view-tuning-validation/1', source: report.source, candidate: chosen,
    validationTicksSha256: digest(run.ticks), summary,
    status: eligible(summary.confusion, config.withPhone) ? 'observed-targets-met' : 'insufficient-or-failing-validation',
    note: 'Uses observed decisions, not replay predictions. Independent collection must be documented by the operator; a different file hash alone cannot prove independence. Observed rates are not statistical proof.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, first, second, ...extra] = process.argv.slice(2);
    if (!first || extra.length || (mode === 'calibrate' ? Boolean(second) : mode !== 'validate' || !second)) {
      throw new Error('usage: tune-trials.mjs calibrate calibration.json | validate tuning-report.json validation.json');
    }
    const load = async path => JSON.parse(await readFile(path, 'utf8'));
    console.log(JSON.stringify(mode === 'calibrate' ? tuneTrials(await load(first))
      : validateTuning(await load(first), await load(second)), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
