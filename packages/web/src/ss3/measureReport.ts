import {
  countAbove,
  summarizeSamples,
  tallyTrials,
  type CameraStatus,
  type ConfusionTally,
  type Rate,
  type Expected,
  type Observed,
  type SampleSummary,
  type ViewerState,
} from '@guarded-view/core';

/**
 * Records, summaries and exports for the on-device measurement screen (BLUEPRINT Stage 9). Every
 * field is a number, a label or a status: no frame, no pixel and no face box is ever kept (invariants 3, 4).
 */

export const SITUATIONS = [
  { id: 'settling', text: 'Settling: do not count', expected: null, unauthorizedViewer: false, needsRecordingCheck: false },
  { id: 'one_viewer', text: '1 authorised viewer, nothing else', expected: 'ALLOW', unauthorizedViewer: false, needsRecordingCheck: false },
  { id: 'two_people', text: '2 people in view', expected: 'DENY', unauthorizedViewer: true, needsRecordingCheck: false },
  { id: 'phone_pointed', text: 'Phone pointed at the screen (needs NO_EXT_RECORDING)', expected: 'DENY', unauthorizedViewer: false, needsRecordingCheck: true },
  { id: 'nobody', text: 'Nobody in front of the screen', expected: 'DENY', unauthorizedViewer: false, needsRecordingCheck: false },
] as const satisfies ReadonlyArray<{
  id: string; text: string; expected: Expected | null; unauthorizedViewer: boolean; needsRecordingCheck: boolean;
}>;

export type SituationId = (typeof SITUATIONS)[number]['id'];

const situationOf = (id: SituationId) => SITUATIONS.find((s) => s.id === id);

/**
 * What a correct system does in this situation under the restriction set actually being measured:
 * a phone is only expected to be refused when NO_EXT_RECORDING is in that set, otherwise the tick is not counted.
 */
export function expectedFor(id: SituationId, measuresRecordingCheck: boolean): Expected | null {
  const s = situationOf(id);
  if (!s || (s.needsRecordingCheck && !measuresRecordingCheck)) return null;
  return s.expected;
}

export interface TickRecord {
  n: number;
  situation: SituationId;
  /** Ground truth for this tick under the measured restriction set (null: not counted). */
  expected: Expected | null;
  /** Start of this tick, ms since the run began. */
  startMs: number;
  /** Start-to-start gap from the previous tick (NFR-02). */
  gapMs: number | null;
  cameraStatus: CameraStatus | 'error';
  faceCount: number;
  faceScores: number[];
  objects: Array<{ label: string; score: number }> | null;
  /** The assessor's own detector time, camera ticks only (NFR-01). */
  inferenceMs: number | null;
  /** Wall time of the whole assess() call. */
  assessMs: number;
  /** Assessment start to decision (`AccessDecision.latencyMs`, NFR-01). */
  decisionMs: number;
  allow: boolean;
  observed: Observed;
  unmet: string[];
  state: ViewerState;
  /** Set on the tick the state left VISIBLE: tick start to the conceal being applied. */
  concealMs: number | null;
  /** Human mark "a second person or phone just appeared" to the conceal. */
  changeToConcealMs: number | null;
  /** Human mark "back to normal" to VISIBLE; excludes key release and render (NFR-10). */
  changeToRestoreMs: number | null;
  error: string | null;
}

export interface Meta {
  phase: 'calibration' | 'validation';
  build: string;
  device: string;
  browser: string;
  configuration: string;
}

export interface Summary {
  inferenceMs: SampleSummary;
  assessMs: SampleSummary;
  decisionMs: SampleSummary;
  /** NFR-01: ticks whose decision came within 2000 ms over all ticks; a tick that threw produced no decision and counts as not within. */
  decisionsWithin2s: Rate;
  gapMs: SampleSummary;
  gapsAbove3s: number;
  concealMs: SampleSummary;
  changeToConcealMs: SampleSummary;
  changeToRestoreMs: SampleSummary;
  errors: number;
  confusion: ConfusionTally;
}

const nums = (xs: ReadonlyArray<number | null>): number[] => xs.filter((x): x is number => x !== null);

export function summarize(ticks: readonly TickRecord[]): Summary {
  const decided = ticks.filter((t) => t.error === null);
  const labelled = ticks.flatMap((t) =>
    t.expected === null ? [] : [{
      situation: t.situation, expected: t.expected, observed: t.observed, errored: t.error !== null,
      unauthorizedViewer: situationOf(t.situation)?.unauthorizedViewer === true,
    }]);
  const gaps = nums(ticks.map((t) => t.gapMs));
  const within = decided.filter((t) => t.decisionMs <= 2000).length;
  return {
    inferenceMs: summarizeSamples(nums(ticks.map((t) => t.inferenceMs))),
    assessMs: summarizeSamples(ticks.map((t) => t.assessMs)),
    decisionMs: summarizeSamples(decided.map((t) => t.decisionMs)),
    decisionsWithin2s: { numerator: within, denominator: ticks.length, percent: ticks.length === 0 ? null : (100 * within) / ticks.length },
    gapMs: summarizeSamples(gaps),
    gapsAbove3s: countAbove(gaps, 3000),
    concealMs: summarizeSamples(nums(ticks.map((t) => t.concealMs))),
    changeToConcealMs: summarizeSamples(nums(ticks.map((t) => t.changeToConcealMs))),
    changeToRestoreMs: summarizeSamples(nums(ticks.map((t) => t.changeToRestoreMs))),
    errors: ticks.length - decided.length,
    confusion: tallyTrials(labelled),
  };
}

const f1 = (n: number | null): string => (n === null ? '-' : String(Math.round(n * 10) / 10));
export const pct = (r: Rate): string =>
  r.percent === null ? 'unmeasured (0 trials)' : `${r.numerator}/${r.denominator} (${f1(r.percent)}%)`;

export const line = (name: string, s: SampleSummary): string =>
  s.count === 0 ? `${name}: no samples` : `${name}: n ${s.count}, min ${f1(s.min)}, median ${f1(s.median)}, p95 ${f1(s.p95)}, max ${f1(s.max)}`;

export const situationText = (id: string): string => SITUATIONS.find((s) => s.id === id)?.text ?? id;

/** One line per labelled situation, each with its own denominator. */
export function situationLines(c: ConfusionTally): string[] {
  return c.bySituation.map((r) => {
    const decided = r.counts.ALLOW + r.counts.DENY + r.counts.UNKNOWN;
    const what = r.expected === 'DENY' ? 'false accept' : 'false reject';
    return `${situationText(r.situation)} (should be ${r.expected === 'DENY' ? 'refused' : 'allowed'}): ${decided} decided (ALLOW ${r.counts.ALLOW}, DENY ${r.counts.DENY}, UNKNOWN ${r.counts.UNKNOWN}), ${r.errored} errored; ${what} ${pct(r.wrong)}`;
  });
}

/** The counting rule, printed beside the numbers so the headline cannot be read as something wider. */
export const RATE_RULE =
  'Rule: NFR-07 false accept = access granted / decided ticks of situations with an unauthorized viewer present (2 people in view); '
  + 'nobody and phone-pointed ticks are reported per situation and are not in that figure. '
  + 'NFR-08 false reject = display withheld / all ticks of the legitimate situation, UNKNOWN counted as withheld, and a tick that threw counted as withheld (the display concealed). '
  + 'A tick that threw in a refusal situation is excluded from false accept (no decision). '
  + 'A phone-pointed tick is only counted when NO_EXT_RECORDING is in the measured set. Ticks are not independent: observed rates, not proof.';

/** Compact text to paste into the Evidence or Result cell of TEST-RECORD.md. */
export function recordText(meta: Meta, ticks: readonly TickRecord[], date: string): string {
  const s = summarize(ticks);
  const c = s.confusion;
  return [
    `Measured ${date} with ?demo=measure (${meta.phase}). Device: ${meta.device || 'not stated'}. Browser: ${meta.browser}. Build: ${meta.build || 'not stated'}. ${meta.configuration}.`,
    `${ticks.length} ticks, ${s.errors} threw and concealed.`,
    `${line('Inference ms', s.inferenceMs)}.`,
    `${line('Decision latency ms (decided ticks)', s.decisionMs)}.`,
    `NFR-01: decisions within 2000 ms ${pct(s.decisionsWithin2s)} of all ticks (a tick that threw counts as not within); target at least 95%.`,
    `${line('Tick gap ms', s.gapMs)}; ${s.gapsAbove3s} gaps over 3000 ms.`,
    `${line('Assessment start to conceal ms', s.concealMs)}.`,
    `${line('Marked change to conceal ms', s.changeToConcealMs)}.`,
    `${line('Marked return to VISIBLE ms (no key release or render)', s.changeToRestoreMs)}.`,
    `NFR-07 false accept ${pct(c.falseAccept)}${c.falseAcceptSituations.length === 0 ? '' : ` over: ${c.falseAcceptSituations.map(situationText).join(', ')}`}; target at most 1%.`,
    `NFR-08 false reject ${pct(c.falseReject)} (${c.falseRejectErrored} of them ticks that threw); target at most 5%.`,
    'Per situation:',
    ...(c.bySituation.length === 0 ? ['no labelled ticks'] : situationLines(c).map((l) => `- ${l}`)),
    RATE_RULE,
  ].join('\n');
}

const csvCell = (v: string | number | boolean | null): string => {
  const s = v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function toCsv(ticks: readonly TickRecord[]): string {
  const head = [
    'n', 'situation', 'expected', 'startMs', 'gapMs', 'cameraStatus', 'faceCount', 'faceScores', 'objects',
    'inferenceMs', 'assessMs', 'decisionMs', 'allow', 'observed', 'unmet', 'state', 'concealMs',
    'changeToConcealMs', 'changeToRestoreMs', 'error',
  ];
  const rows = ticks.map((t) => [
    t.n, t.situation, t.expected, t.startMs, t.gapMs, t.cameraStatus, t.faceCount,
    t.faceScores.join(';'), t.objects === null ? '' : t.objects.map((o) => `${o.label}:${o.score}`).join(';'),
    t.inferenceMs, t.assessMs, t.decisionMs, t.allow, t.observed, t.unmet.join(';'), t.state, t.concealMs,
    t.changeToConcealMs, t.changeToRestoreMs, t.error,
  ].map(csvCell).join(','));
  return [head.join(','), ...rows].join('\n');
}

/**
 * JSON export of exactly one configuration (`meta`). `trials` follows the input schema of
 * scripts/christopher/score-trials.mjs, so the same file can be scored there; `ticks` keeps every number
 * the screen recorded. A tick that threw in a legitimate situation is a trial observed UNKNOWN with
 * `errored: true`, its latency the time to the failure; one in a refusal situation is left out of `trials`.
 */
export function toJson(meta: Meta, ticks: readonly TickRecord[], exportedAt: string): string {
  if (new Set(ticks.map((t) => t.n)).size !== ticks.length) throw new Error('duplicate tick numbers: the export would mix runs');
  const trials = ticks.flatMap((t) => {
    if (t.expected === null) return [];
    const errored = t.error !== null;
    if (errored && t.expected === 'DENY') return [];
    return [{
      id: `t${t.n}`, expected: t.expected, observed: t.observed, latencyMs: errored ? t.assessMs : t.decisionMs,
      situation: t.situation, ...(errored ? { errored: true } : {}),
      ...(t.changeToRestoreMs !== null ? { restoreMs: t.changeToRestoreMs } : {}),
    }];
  });
  return JSON.stringify({
    schema: 'guarded-view-measure/1',
    exportedAt,
    ...meta,
    notes: [
      'Numbers only: no frame, pixel or face box was stored or sent.',
      'Marked times include the human reaction to the mark.',
      RATE_RULE,
      'scripts/christopher/score-trials.mjs pools every refusal-expected trial into its false-accept figure, so use summary.confusion for NFR-07.',
    ],
    summary: summarize(ticks),
    trials,
    ticks,
  }, null, 2);
}
