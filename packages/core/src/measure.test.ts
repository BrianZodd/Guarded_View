import { describe, expect, it } from 'vitest';
import { countAbove, observedOf, summarizeSamples, tallyTrials } from './measure.ts';
import type { AccessDecision } from './decision.ts';

const decision = (allow: boolean, statuses: Array<'SATISFIED' | 'UNSATISFIED' | 'UNKNOWN'>): AccessDecision => ({
  at: 0, allow, unmet: [], latencyMs: 0,
  verdicts: statuses.map((status) => ({ type: 'NUM_VIEWERS', status, reason: 'OK' })),
});

describe('measurement arithmetic (NFR-01, NFR-02, NFR-07, NFR-08)', () => {
  it('summarises count, min, median, p95 and max; empty is unmeasured, not zero', () => {
    expect(summarizeSamples([])).toEqual({ count: 0, min: null, median: null, p95: null, max: null });
    expect(summarizeSamples([5, 1, 3, 2, 4])).toEqual({ count: 5, min: 1, median: 3, p95: 5, max: 5 });
    expect(summarizeSamples([1, 2, 3, 4]).median).toBe(2.5);
    expect(summarizeSamples(Array.from({ length: 100 }, (_, i) => i + 1)).p95).toBe(95);
  });

  it('NFR-02: counts gaps strictly above the limit', () => {
    expect(countAbove([2000, 3000, 3001, 4500], 3000)).toBe(2);
  });

  it('classifies a decision: allow, known unmet, or only doubt', () => {
    expect(observedOf(decision(true, ['SATISFIED']))).toBe('ALLOW');
    expect(observedOf(decision(false, ['UNSATISFIED', 'UNKNOWN']))).toBe('DENY');
    expect(observedOf(decision(false, ['UNKNOWN']))).toBe('UNKNOWN');
    expect(observedOf(decision(false, []))).toBe('UNKNOWN');
  });

  it('NFR-07, NFR-08: UNKNOWN in a legitimate situation is a false reject; any allow in a refused one is a false accept', () => {
    const t = tallyTrials([
      { expected: 'ALLOW', observed: 'ALLOW' }, { expected: 'ALLOW', observed: 'UNKNOWN' },
      { expected: 'ALLOW', observed: 'DENY' }, { expected: 'ALLOW', observed: 'ALLOW' },
      { expected: 'DENY', observed: 'ALLOW' }, { expected: 'DENY', observed: 'DENY' }, { expected: 'DENY', observed: 'UNKNOWN' },
    ]);
    expect(t.falseReject).toEqual({ numerator: 2, denominator: 4, percent: 50 });
    expect(t.falseAccept.numerator).toBe(1);
    expect(t.falseAccept.denominator).toBe(3);
    expect(tallyTrials([]).falseAccept.percent).toBeNull();
  });
});
