import { describe, expect, it } from 'vitest';
import { TICK_MS, countAbove, observedOf, summarizeSamples, tallyTrials } from './measure.ts';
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

  it('NFR-08: UNKNOWN and an errored tick in a legitimate situation are false rejects', () => {
    const t = tallyTrials([
      { situation: 'one', expected: 'ALLOW', observed: 'ALLOW' }, { situation: 'one', expected: 'ALLOW', observed: 'UNKNOWN' },
      { situation: 'one', expected: 'ALLOW', observed: 'DENY' }, { situation: 'one', expected: 'ALLOW', observed: 'ALLOW' },
      { situation: 'one', expected: 'ALLOW', observed: 'UNKNOWN', errored: true },
    ]);
    expect(t.falseReject).toEqual({ numerator: 3, denominator: 5, percent: 60 });
    expect(t.falseRejectErrored).toBe(1);
    expect(t.bySituation[0]?.errored).toBe(1);
  });

  it('NFR-07: only refusal situations with an unauthorized viewer present enter the headline; the rest are per situation', () => {
    const trials = [
      ...Array.from({ length: 4 }, () => ({ situation: 'two', expected: 'DENY' as const, observed: 'DENY' as const, unauthorizedViewer: true })),
      { situation: 'two', expected: 'DENY' as const, observed: 'ALLOW' as const, unauthorizedViewer: true },
      ...Array.from({ length: 95 }, () => ({ situation: 'nobody', expected: 'DENY' as const, observed: 'DENY' as const })),
      { situation: 'two', expected: 'DENY' as const, observed: 'UNKNOWN' as const, unauthorizedViewer: true, errored: true },
    ];
    const t = tallyTrials(trials);
    expect(t.falseAccept).toEqual({ numerator: 1, denominator: 5, percent: 20 });
    expect(t.falseAcceptSituations).toEqual(['two']);
    const nobody = t.bySituation.find((r) => r.situation === 'nobody');
    expect(nobody?.wrong).toEqual({ numerator: 0, denominator: 95, percent: 0 });
    expect(t.bySituation.find((r) => r.situation === 'two')?.errored).toBe(1);
    expect(tallyTrials([]).falseAccept.percent).toBeNull();
  });

  it('the core tick interval is inside the NFR-02 and NFR-10 ceilings', () => {
    expect(TICK_MS).toBeLessThanOrEqual(3000);
  });
});
