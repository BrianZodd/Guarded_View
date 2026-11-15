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

export interface ConfusionTally {
  counts: Record<Expected, Record<Observed, number>>;
  /** Display granted where it should have been refused. NFR-07. */
  falseAccept: Rate;
  /** Display withheld in a legitimate situation; UNKNOWN counts, since it conceals. NFR-08. */
  falseReject: Rate;
}

const rate = (numerator: number, denominator: number): Rate => ({
  numerator, denominator, percent: denominator === 0 ? null : (100 * numerator) / denominator,
});

export function tallyTrials(trials: ReadonlyArray<{ expected: Expected; observed: Observed }>): ConfusionTally {
  const counts: ConfusionTally['counts'] = {
    ALLOW: { ALLOW: 0, DENY: 0, UNKNOWN: 0 },
    DENY: { ALLOW: 0, DENY: 0, UNKNOWN: 0 },
  };
  for (const t of trials) counts[t.expected][t.observed] += 1;
  const deny = counts.DENY;
  const allow = counts.ALLOW;
  return {
    counts,
    falseAccept: rate(deny.ALLOW, deny.ALLOW + deny.DENY + deny.UNKNOWN),
    falseReject: rate(allow.DENY + allow.UNKNOWN, allow.ALLOW + allow.DENY + allow.UNKNOWN),
  };
}
