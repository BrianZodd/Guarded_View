import { describe, expect, it } from 'vitest';
import cases from './fixtures/situations.json' with { type: 'json' };
import sequences from './fixtures/sequences.json' with { type: 'json' };
import { evaluate, startTally, tallyViewers } from './evaluate.ts';
import { effectiveRestrictions, isNewRefusal, reduceViewer } from './viewerMachine.ts';
import { TICK_MS, observedOf, tallyTrials } from './measure.ts';
import { parseRestrictionSet, type RestrictionSet, type RestrictionType } from './restrictions.ts';
import type { SituationalAssessment } from './assessment.ts';
import type { EvaluationContext, ViewerState } from './decision.ts';
import type { PermitResponse } from './protocol.ts';

/*
 * Engine half of NFR-07, NFR-08 and NFR-10, with no camera. Every input is a hand-written
 * assessment (fixtures/*.json, "synthetic": true): these prove what the engine decides for a given
 * assessment, never how often a real detector produces it. The measured rates come from the
 * `?demo=measure` screen on a device.
 */

interface Case {
  id: string;
  situation: string;
  truth: 'ALLOW' | 'DENY';
  expect: 'ALLOW' | 'DENY';
  restrictions: unknown;
  assessment: unknown;
  reasons: string[];
  viewerId?: string;
  thresholdGap?: string;
  unauthorizedViewer?: boolean;
}

const { defaults } = cases;
const allCases = cases.cases as Case[];

function ctxFor(c: Case): EvaluationContext {
  return {
    viewerId: c.viewerId ?? defaults.viewerId,
    viewerTally: { total: 0, lastCount: 0 },
    online: true,
    faceScoreThreshold: defaults.faceScoreThreshold,
    objectScoreThreshold: defaults.objectScoreThreshold,
  };
}

const decide = (c: Case) =>
  evaluate(parseRestrictionSet(c.restrictions), c.assessment as SituationalAssessment, ctxFor(c), 0, 0);

describe('replay harness: labelled situations through the real engine', () => {
  it('the fixtures are marked synthetic and every restriction set parses', () => {
    expect(cases.synthetic).toBe(true);
    expect(sequences.synthetic).toBe(true);
    for (const c of allCases) expect(() => parseRestrictionSet(c.restrictions), c.id).not.toThrow();
  });

  it.each(allCases.map((c) => [c.id, c] as const))('NFR-07, NFR-08: %s', (_id, c) => {
    const d = decide(c);
    expect(d.allow ? 'ALLOW' : 'DENY').toBe(c.expect);
    expect(d.verdicts.map((v) => v.reason)).toEqual(c.reasons);
  });

  it('NFR-07: a refused situation the engine allows must carry a documented threshold gap', () => {
    for (const c of allCases.filter((x) => x.truth === 'DENY' && x.expect === 'ALLOW')) {
      expect(c.thresholdGap, c.id).toBeTruthy();
    }
  });

  it('NFR-07, NFR-08: the replay counts the two documented threshold gaps; NFR-07 only over unauthorized-viewer cases', () => {
    const t = tallyTrials(allCases.map((c) => ({
      situation: c.situation, expected: c.truth, observed: observedOf(decide(c)),
      ...(c.unauthorizedViewer === true ? { unauthorizedViewer: true } : {}),
    })));
    const viewerCases = allCases.filter((c) => c.unauthorizedViewer === true);
    expect(allCases.filter((c) => c.thresholdGap)).toHaveLength(2);
    expect(allCases.filter((c) => c.truth === 'ALLOW' && c.unauthorizedViewer !== undefined)).toEqual([]);
    expect(t.falseAccept).toMatchObject({ numerator: 1, denominator: viewerCases.length });
    expect(viewerCases.length).toBeLessThan(allCases.filter((c) => c.truth === 'DENY').length);
    expect(t.falseReject.numerator).toBe(1);
    // A refusal situation with no viewer present cannot be a false accept, and no row is diluted by another.
    expect(t.bySituation.find((r) => r.situation === 'nobody')?.wrong).toMatchObject({ numerator: 0, denominator: 1 });
    expect(t.bySituation.find((r) => r.situation === '2 people')?.wrong.numerator).toBe(1);
  });

  it('claim 9: phone-present cases are refused and phone-absent cases are allowed', () => {
    const present = allCases.filter((c) => c.situation === 'phone pointed at screen');
    const absent = allCases.filter((c) => c.situation === '1 authorised viewer, no phone');
    expect(present.length).toBeGreaterThanOrEqual(3);
    expect(absent.length).toBeGreaterThanOrEqual(3);
    expect(present.map((c) => decide(c).allow)).not.toContain(true);
    expect(absent.map((c) => decide(c).allow)).not.toContain(false);
  });
});

interface Step {
  step: 'assess' | 'requested' | 'permit' | 'revoked';
  assessment?: unknown;
  permit?: PermitResponse;
  expectState?: ViewerState;
  expectAllow?: boolean;
  expectRequestsPermit?: boolean;
}

interface Sequence {
  id: string;
  covers: string;
  restrictions: unknown;
  initialViewerTotal: number;
  steps: Step[];
}

interface Tick { state: ViewerState; allow: boolean; asks: boolean }

/** Drives the pure pieces in the order useViewerSession does; each assess step is one tick. */
function replay(seq: Sequence): Tick[] {
  const original: RestrictionSet = parseRestrictionSet(seq.restrictions);
  let state: ViewerState = 'CONCEALED';
  let tally = startTally(seq.initialViewerTotal);
  let permit: PermitResponse | null = null;
  let lastSent: readonly RestrictionType[] | null = null;
  const ticks: Tick[] = [];
  for (const s of seq.steps) {
    if (s.step === 'assess') {
      const sa = s.assessment as SituationalAssessment;
      const d = evaluate(effectiveRestrictions(original, permit), sa, {
        viewerId: 'recipient', viewerTally: tally, online: true, faceScoreThreshold: 0.5, objectScoreThreshold: 0.5,
      }, 0, 0);
      tally = tallyViewers(tally, sa, 0.5);
      const prev = state;
      state = reduceViewer(state, { kind: 'DECISION', decision: d });
      if (state === 'VISIBLE' && prev !== 'VISIBLE') lastSent = null;
      const asks = isNewRefusal(state, d, lastSent);
      if (asks) lastSent = d.unmet;
      ticks.push({ state, allow: d.allow, asks });
    } else if (s.step === 'requested') {
      state = reduceViewer(state, { kind: 'PERMIT_REQUESTED' });
    } else if (s.step === 'permit' && s.permit) {
      permit = s.permit;
      if (s.permit.decision === 'DENY') {
        state = reduceViewer(state, { kind: 'PERMIT_DENIED' });
      } else {
        state = reduceViewer(state, { kind: 'PERMIT_GRANTED', removed: s.permit.decision === 'REMOVE' ? s.permit.remove : [] });
        lastSent = null;
      }
      expect(state, `${seq.id}: after the permit`).toBe(s.expectState);
    } else {
      state = reduceViewer(state, { kind: 'REVOKED' });
    }
  }
  return ticks;
}

const allSequences = sequences.sequences as unknown as Sequence[];
const byId = (id: string): Sequence => allSequences.find((s) => s.id === id) as Sequence;

describe('replay harness: scripted sequences through the engine and the viewer state machine', () => {
  it.each(allSequences.map((s) => [s.id, s] as const))('FR-23, FR-25, NFR-10: %s', (_id, seq) => {
    const ticks = replay(seq);
    const assessed = seq.steps.filter((s) => s.step === 'assess');
    expect(ticks).toHaveLength(assessed.length);
    assessed.forEach((s, i) => {
      expect(ticks[i], `${seq.id} tick ${i + 1}`).toEqual({
        state: s.expectState, allow: s.expectAllow, asks: s.expectRequestsPermit,
      });
    });
  });

  it('FR-23, Fig. 4 step 428: the tick that sees a second person is the tick that conceals', () => {
    const states = replay(byId('person-joins-then-leaves')).map((t) => t.state);
    expect(states.slice(0, 3)).toEqual(['VISIBLE', 'VISIBLE', 'CONCEALED']);
  });

  it('NFR-10, logic only: display returns on the first tick after the situation clears, inside 5000 ms', () => {
    const ticks = replay(byId('person-joins-then-leaves'));
    const lastRefused = ticks.map((t) => t.allow).lastIndexOf(false);
    expect(ticks[lastRefused + 1]?.state).toBe('VISIBLE');
    // Worst case the first satisfied assessment lands one tick after the situation clears; key release and render are not in this harness.
    expect(TICK_MS).toBeLessThanOrEqual(5000);
  });
});
