import type { AccessDecision } from './decision.ts';

/**
 * Pure arithmetic shared by the on-device measurement screen (`?demo=measure`) and the CI replay
 * harness (`harness.test.ts`), so both count a false accept and a false reject the same way (NFR-07,
 * NFR-08). Numbers only: nothing here can hold a frame.
 */

export interface SampleSummary {
  count: number;
  min: number | null;
  median: number | null;
  p95: number | null;
  max: number | null;
}

/** Nearest-rank percentile on an ascending array, the definition AssessorDemo already uses. */
function nearestRank(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

export function summarizeSamples(samples: readonly number[]): SampleSummary {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  const median = n === 0 ? null : n % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return { count: n, min: sorted[0] ?? null, median, p95: nearestRank(sorted, 95), max: sorted[n - 1] ?? null };
}

export function countAbove(samples: readonly number[], limit: number): number {
  return samples.filter((x) => x > limit).length;
}

/** What a correct system does in the true situation, and what the engine did. */
export type Expected = 'ALLOW' | 'DENY';
export type Observed = 'ALLOW' | 'DENY' | 'UNKNOWN';

/** ALLOW; DENY when some restriction is known unmet; UNKNOWN when the only doubt is an UNKNOWN verdict. */
export function observedOf(decision: AccessDecision): Observed {
  if (decision.allow) return 'ALLOW';
  return decision.verdicts.some((v) => v.status === 'UNSATISFIED') ? 'DENY' : 'UNKNOWN';
}

export interface Rate {
  numerator: number;
  denominator: number;
  /** null when the denominator is 0: unmeasured, never 0%. */
  percent: number | null;
}

export interface LabelledTrial {
  situation: string;
  expected: Expected;
  observed: Observed;
  /** True when the tick threw: no decision was reached, so the display was concealed. */
  errored?: boolean;
  /** A refusal-expected situation in which an unauthorized viewer is present, the only kind NFR-07 counts. */
  unauthorizedViewer?: boolean;
}

export interface SituationTally {
  situation: string;
  expected: Expected;
  /** Ticks that reached a decision. */
  counts: Record<Observed, number>;
  /** Ticks that threw, counted apart from `counts`. */
  errored: number;
  /**
   * Expected ALLOW: the false-reject rate, over every tick including errored ones (a concealed legitimate
   * viewer is a refusal). Expected DENY: the false-accept rate, over decided ticks only.
   */
  wrong: Rate;
}

export interface ConfusionTally {
  bySituation: SituationTally[];
  /** NFR-07: access granted ÷ decided ticks of the refusal-expected situations with an unauthorized viewer present. */
  falseAccept: Rate;
  /** Situations the NFR-07 figure covers; nobody, phone and the other refusals are in `bySituation` only. */
  falseAcceptSituations: string[];
  /** NFR-08: display withheld ÷ every tick of the legitimate situations, errored ticks included. UNKNOWN counts. */
  falseReject: Rate;
  /** Errored ticks inside `falseReject`. */
  falseRejectErrored: number;
}

const rate = (numerator: number, denominator: number): Rate => ({
  numerator, denominator, percent: denominator === 0 ? null : (100 * numerator) / denominator,
});

const emptyCounts = (): Record<Observed, number> => ({ ALLOW: 0, DENY: 0, UNKNOWN: 0 });

export function tallyTrials(trials: readonly LabelledTrial[]): ConfusionTally {
  const rows = new Map<string, SituationTally>();
  let faNum = 0;
  let faDen = 0;
  let frNum = 0;
  let frDen = 0;
  let frErrored = 0;
  const faSituations = new Set<string>();
  for (const t of trials) {
    const key = `${t.expected}|${t.situation}`;
    let row = rows.get(key);
    if (!row) {
      row = { situation: t.situation, expected: t.expected, counts: emptyCounts(), errored: 0, wrong: rate(0, 0) };
      rows.set(key, row);
    }
    if (t.errored === true) row.errored += 1;
    else row.counts[t.observed] += 1;
    if (t.expected === 'ALLOW') {
      frDen += 1;
      if (t.errored === true || t.observed !== 'ALLOW') frNum += 1;
      if (t.errored === true) frErrored += 1;
    } else if (t.unauthorizedViewer === true) {
      faSituations.add(t.situation);
      if (t.errored !== true) {
        faDen += 1;
        if (t.observed === 'ALLOW') faNum += 1;
      }
    }
  }
  for (const row of rows.values()) {
    const decided = row.counts.ALLOW + row.counts.DENY + row.counts.UNKNOWN;
    row.wrong = row.expected === 'ALLOW'
      ? rate(row.counts.DENY + row.counts.UNKNOWN + row.errored, decided + row.errored)
      : rate(row.counts.ALLOW, decided);
  }
  return {
    bySituation: [...rows.values()],
    falseAccept: rate(faNum, faDen),
    falseAcceptSituations: [...faSituations],
    falseReject: rate(frNum, frDen),
    falseRejectErrored: frErrored,
  };
}

/** Decision cadence of the viewer hook: one assessment every TICK_MS (NFR-02, NFR-10). */
export const TICK_MS = 2000;
