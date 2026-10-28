import { describe, expect, it } from 'vitest';
import type { SituationalAssessment } from './assessment.ts';
import { evaluateAccess, type EvaluationContext } from './decision.ts';
import { parseRestrictionSet } from './restrictions.ts';

function assessment(
  faceCount = 1,
  status: SituationalAssessment['camera']['status'] = 'ok',
): SituationalAssessment {
  return {
    at: 1_000,
    camera: {
      status,
      faces: Array.from({ length: faceCount }, () => ({
        score: 0.9,
        box: { x: 0.2, y: 0.2, w: 0.3, h: 0.4 },
      })),
      frame: { width: 640, height: 480 },
      inferenceMs: 5,
    },
  };
}

function context(viewerId: string): EvaluationContext {
  return { viewerId, viewerTally: { total: 0, lastCount: 0 }, online: true, faceScoreThreshold: 0.5, objectScoreThreshold: 0.5 };
}

describe('account restrictions (FR-14, FR-20, NFR-04)', () => {
  it.each([
    { type: 'ALLOW_PEOPLE', viewerId: 'fergie', allow: true, status: 'SATISFIED', reason: 'OK' },
    { type: 'ALLOW_PEOPLE', viewerId: 'mallory', allow: false, status: 'UNSATISFIED', reason: 'NOT_ALLOWED_PERSON' },
    { type: 'DENY_PEOPLE', viewerId: 'fergie', allow: false, status: 'UNSATISFIED', reason: 'DENIED_PERSON' },
    { type: 'DENY_PEOPLE', viewerId: 'mallory', allow: true, status: 'SATISFIED', reason: 'OK' },
  ] as const)('$type for $viewerId returns $status ($reason)', ({ type, viewerId, allow, status, reason }) => {
    const set = parseRestrictionSet({ version: 1, restrictions: [{ type, people: ['fergie'] }] });
    const decision = evaluateAccess(set, assessment(), context(viewerId));

    expect(decision.allow).toBe(allow);
    expect(decision.verdicts).toEqual([{ type, status, reason }]);
    expect(decision.unmet).toEqual(allow ? [] : [type]);
  });
});


describe('identity camera evidence (FR-19, FR-21, NFR-21)', () => {
  for (const type of ['ALLOW_PEOPLE', 'DENY_PEOPLE'] as const) {
    const viewerId = type === 'ALLOW_PEOPLE' ? 'fergie' : 'mallory';
    const set = parseRestrictionSet({ version: 1, restrictions: [{ type, people: ['fergie'] }] });

    it.each([
      { count: 0, status: 'ok', reason: 'NO_FACE', verdict: 'UNKNOWN' },
      { count: 2, status: 'ok', reason: 'TOO_MANY_FACES', verdict: 'UNSATISFIED' },
      { count: 1, status: 'denied', reason: 'CAMERA_DENIED', verdict: 'UNKNOWN' },
      { count: 1, status: 'absent', reason: 'CAMERA_UNAVAILABLE', verdict: 'UNKNOWN' },
      { count: 1, status: 'obstructed', reason: 'CAMERA_UNAVAILABLE', verdict: 'UNKNOWN' },
      { count: 1, status: 'stale', reason: 'CAMERA_UNAVAILABLE', verdict: 'UNKNOWN' },
    ] as const)(`${type} conceals for $count faces and camera $status`, ({ count, status, reason, verdict }) => {
      const decision = evaluateAccess(set, assessment(count, status), context(viewerId));
      expect(decision.allow).toBe(false);
      expect(decision.verdicts).toEqual([{ type, status: verdict, reason }]);
      expect(decision.unmet).toEqual([type]);
    });

    it(`${type} ignores faces below the confidence threshold`, () => {
      const a = assessment();
      a.camera.faces = [{ score: 0.49, box: { x: 0, y: 0, w: 0.3, h: 0.4 } }];
      expect(evaluateAccess(set, a, context(viewerId)).verdicts).toEqual([
        { type, status: 'UNKNOWN', reason: 'NO_FACE' },
      ]);
      a.camera.faces[0]!.score = 0.5;
      expect(evaluateAccess(set, a, context(viewerId)).allow).toBe(true);
      a.camera.faces.push({ score: 0.49, box: { x: 0.5, y: 0, w: 0.3, h: 0.4 } });
      expect(evaluateAccess(set, a, context(viewerId)).allow).toBe(true);
    });
  }

  it('a deny list blocks an account even when the allow list includes it (FR-20)', () => {
    const set = parseRestrictionSet({ version: 1, restrictions: [
      { type: 'ALLOW_PEOPLE', people: ['fergie'] },
      { type: 'DENY_PEOPLE', people: ['fergie'] },
    ] });
    const result = evaluateAccess(set, assessment(), context('fergie'));
    expect(result.allow).toBe(false);
    expect(result.unmet).toEqual(['DENY_PEOPLE']);
    expect(result.verdicts).toEqual([
      { type: 'ALLOW_PEOPLE', status: 'SATISFIED', reason: 'OK' },
      { type: 'DENY_PEOPLE', status: 'UNSATISFIED', reason: 'DENIED_PERSON' },
    ]);
  });
});

describe('missing identity fails closed (FR-14, FR-21)', () => {
  it.each(['ALLOW_PEOPLE', 'DENY_PEOPLE'] as const)('%s withholds when account is missing', (type) => {
    const set = parseRestrictionSet({ version: 1, restrictions: [{ type, people: ['fergie'] }] });
    const result = evaluateAccess(set, assessment(), context(''));
    expect(result.allow).toBe(false);
    expect(result.verdicts).toEqual([{ type, status: 'UNKNOWN', reason: 'NOT_ALLOWED_PERSON' }]);
  });
});
