import {
  countAbove,
  summarizeSamples,
  tallyTrials,
  type CameraStatus,
  type ConfusionTally,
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
  { id: 'settling', text: 'Settling: do not count', expected: null },
  { id: 'one_viewer', text: '1 authorised viewer, nothing else', expected: 'ALLOW' },
  { id: 'two_people', text: '2 people in view', expected: 'DENY' },
  { id: 'phone_pointed', text: 'Phone pointed at the screen (needs NO_EXT_RECORDING)', expected: 'DENY' },
  { id: 'nobody', text: 'Nobody in front of the screen', expected: 'DENY' },
] as const satisfies ReadonlyArray<{ id: string; text: string; expected: Expected | null }>;

export type SituationId = (typeof SITUATIONS)[number]['id'];

export const expectedFor = (id: SituationId): Expected | null => SITUATIONS.find((s) => s.id === id)?.expected ?? null;

export interface TickRecord {
  n: number;
  situation: SituationId;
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
  decisionsWithin2s: { numerator: number; denominator: number };
  gapMs: SampleSummary;
  gapsAbove3s: number;
  concealMs: SampleSummary;
  changeToConcealMs: SampleSummary;
  changeToRestoreMs: SampleSummary;
  errors: number;
  confusion: ConfusionTally;
  bySituation: Record<string, Record<Observed, number>>;
}

const nums = (xs: ReadonlyArray<number | null>): number[] => xs.filter((x): x is number => x !== null);

export function summarize(ticks: readonly TickRecord[]): Summary {
  const decided = ticks.filter((t) => t.error === null);
  const labelled = decided.flatMap((t) => {
    const expected = expectedFor(t.situation);
    return expected === null ? [] : [{ expected, observed: t.observed }];
  });
  const gaps = nums(ticks.map((t) => t.gapMs));
  const bySituation: Summary['bySituation'] = {};
  for (const t of ticks) {
    if (expectedFor(t.situation) === null) continue;
    const row = (bySituation[t.situation] ??= { ALLOW: 0, DENY: 0, UNKNOWN: 0 });
    row[t.observed] += 1;
  }
  return {
    inferenceMs: summarizeSamples(nums(ticks.map((t) => t.inferenceMs))),
    assessMs: summarizeSamples(ticks.map((t) => t.assessMs)),
    decisionMs: summarizeSamples(decided.map((t) => t.decisionMs)),
    decisionsWithin2s: { numerator: decided.filter((t) => t.decisionMs <= 2000).length, denominator: decided.length },
    gapMs: summarizeSamples(gaps),
    gapsAbove3s: countAbove(gaps, 3000),
    concealMs: summarizeSamples(nums(ticks.map((t) => t.concealMs))),
    changeToConcealMs: summarizeSamples(nums(ticks.map((t) => t.changeToConcealMs))),
    changeToRestoreMs: summarizeSamples(nums(ticks.map((t) => t.changeToRestoreMs))),
    errors: ticks.length - decided.length,
    confusion: tallyTrials(labelled),
    bySituation,
  };
}

const f1 = (n: number | null): string => (n === null ? '-' : String(Math.round(n * 10) / 10));
const pct = (r: { numerator: number; denominator: number; percent: number | null }): string =>
  r.percent === null ? 'unmeasured (0 trials)' : `${r.numerator}/${r.denominator} (${f1(r.percent)}%)`;

export const line = (name: string, s: SampleSummary): string =>
  s.count === 0 ? `${name}: no samples` : `${name}: n ${s.count}, min ${f1(s.min)}, median ${f1(s.median)}, p95 ${f1(s.p95)}, max ${f1(s.max)}`;

/** Compact text to paste into the Evidence or Result cell of TEST-RECORD.md. */
export function recordText(meta: Meta, ticks: readonly TickRecord[], date: string): string {
  const s = summarize(ticks);
  return [
    `Measured ${date} with ?demo=measure (${meta.phase}). Device: ${meta.device || 'not stated'}. Browser: ${meta.browser}. Build: ${meta.build || 'not stated'}. ${meta.configuration}.`,
    `${ticks.length} ticks, ${s.errors} failed closed on an error.`,
    `${line('Inference ms', s.inferenceMs)}.`,
    `${line('Decision latency ms', s.decisionMs)}; ${s.decisionsWithin2s.numerator}/${s.decisionsWithin2s.denominator} within 2000 ms.`,
    `${line('Tick gap ms', s.gapMs)}; ${s.gapsAbove3s} gaps over 3000 ms.`,
    `${line('Assessment start to conceal ms', s.concealMs)}.`,
    `${line('Marked change to conceal ms', s.changeToConcealMs)}.`,
    `${line('Marked return to VISIBLE ms (no key release or render)', s.changeToRestoreMs)}.`,
    `Labelled ticks: false accept ${pct(s.confusion.falseAccept)}, false reject ${pct(s.confusion.falseReject)} (UNKNOWN counts as a reject).`,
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
    t.n, t.situation, expectedFor(t.situation), t.startMs, t.gapMs, t.cameraStatus, t.faceCount,
    t.faceScores.join(';'), t.objects === null ? '' : t.objects.map((o) => `${o.label}:${o.score}`).join(';'),
    t.inferenceMs, t.assessMs, t.decisionMs, t.allow, t.observed, t.unmet.join(';'), t.state, t.concealMs,
    t.changeToConcealMs, t.changeToRestoreMs, t.error,
  ].map(csvCell).join(','));
  return [head.join(','), ...rows].join('\n');
}

/**
 * JSON export. `trials` follows the input schema of scripts/christopher/score-trials.mjs, so the same
 * file can be scored there; `ticks` keeps every number the screen recorded.
 */
export function toJson(meta: Meta, ticks: readonly TickRecord[], exportedAt: string): string {
  const trials = ticks.flatMap((t) => {
    const expected = expectedFor(t.situation);
    if (expected === null || t.error !== null) return [];
    return [{
      id: `t${t.n}`, expected, observed: t.observed, latencyMs: t.decisionMs,
      ...(t.changeToRestoreMs !== null ? { restoreMs: t.changeToRestoreMs } : {}),
    }];
  });
  return JSON.stringify({
    schema: 'guarded-view-measure/1',
    exportedAt,
    ...meta,
    notes: ['Numbers only: no frame, pixel or face box was stored or sent.', 'Marked times include the human reaction to the mark.'],
    summary: summarize(ticks),
    trials,
    ticks,
  }, null, 2);
}
