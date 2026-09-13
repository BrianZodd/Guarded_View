import { describe, expect, it } from 'vitest';
import { evaluate, evaluateRestriction, haversineM, summarize } from './evaluate.ts';
import { assessmentWithFaces } from './fakes.ts';
import type { CameraStatus, SituationalAssessment } from './assessment.ts';
import type { EvaluationContext } from './decision.ts';
import type { Restriction, RestrictionSet } from './restrictions.ts';

const VIEWER = 'bob@example.com';

const ctx = (over: Partial<EvaluationContext> = {}): EvaluationContext => ({
  viewerId: VIEWER,
  sessionMaxFaces: 0,
  online: true,
  faceScoreThreshold: 0.5,
  ...over,
});

const set = (...restrictions: Restriction[]): RestrictionSet => ({ version: 1, restrictions });

const withCamera = (status: CameraStatus): SituationalAssessment =>
  assessmentWithFaces(0, { camera: { status, faces: [], frame: { width: 640, height: 480 }, inferenceMs: 0 } });

const withScores = (...scores: number[]): SituationalAssessment =>
  assessmentWithFaces(0, {
    camera: {
      status: 'ok',
      faces: scores.map((score) => ({ score, box: { x: 0.4, y: 0.3, w: 0.2, h: 0.3 } })),
      frame: { width: 640, height: 480 },
      inferenceMs: 12,
    },
  });

// FAU Boca Raton, roughly. 0.0008 degrees of latitude is about 89 m; 0.01 degrees is about 1.1 km.
const HOME = { lat: 26.3725, lon: -80.1016 };
const FENCE: Restriction = { type: 'ALLOWED_LOCATION', ...HOME, radiusM: 100 };
const at = (dLat: number, accuracyM?: number): SituationalAssessment =>
  assessmentWithFaces(1, {
    location: { status: 'ok', lat: HOME.lat + dLat, lon: HOME.lon, ...(accuracyM !== undefined ? { accuracyM } : {}) },
  });

const FRAME = new Uint8Array([0xff, 0xd8, 0xff]);

describe('evaluateRestriction: camera-based restrictions', () => {
  it('FR-20: one face under NUM_VIEWERS max 1 is satisfied', () => {
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, assessmentWithFaces(1), ctx()))
      .toEqual({ type: 'NUM_VIEWERS', status: 'SATISFIED', reason: 'OK' });
  });

  it('FR-19, FR-23: two faces under NUM_VIEWERS max 1 is TOO_MANY_FACES', () => {
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, assessmentWithFaces(2), ctx()))
      .toEqual({ type: 'NUM_VIEWERS', status: 'UNSATISFIED', reason: 'TOO_MANY_FACES' });
  });

  it('FR-21: no face in frame is UNKNOWN NO_FACE', () => {
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, assessmentWithFaces(0), ctx()))
      .toEqual({ type: 'NUM_VIEWERS', status: 'UNKNOWN', reason: 'NO_FACE' });
  });

  it('FR-21: a face below the score threshold is not a confident result and does not count', () => {
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, withScores(0.3), ctx()).reason).toBe('NO_FACE');
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, withScores(0.3, 0.9), ctx()).status).toBe('SATISFIED');
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, withScores(0.5, 0.9), ctx()).status).toBe('UNSATISFIED');
  });

  it('NFR-21: camera permission denied is UNKNOWN CAMERA_DENIED', () => {
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, withCamera('denied'), ctx()))
      .toEqual({ type: 'NUM_VIEWERS', status: 'UNKNOWN', reason: 'CAMERA_DENIED' });
  });

  it.each(['stale', 'obstructed', 'absent'] as const)(
    'NFR-09, NFR-21: camera %s is UNKNOWN CAMERA_UNAVAILABLE for every camera-based type',
    (status) => {
      const rules: Restriction[] = [
        { type: 'NUM_VIEWERS', max: 1 },
        { type: 'MAX_VIEWERS', max: 1 },
        { type: 'ALLOW_PEOPLE', people: [VIEWER] },
        { type: 'DENY_PEOPLE', people: ['eve@example.com'] },
      ];
      for (const r of rules) {
        expect(evaluateRestriction(r, withCamera(status), ctx())).toEqual({ type: r.type, status: 'UNKNOWN', reason: 'CAMERA_UNAVAILABLE' });
      }
    },
  );

  it('FR-20: ALLOW_PEOPLE with the viewer in the list and one face is satisfied', () => {
    expect(evaluateRestriction({ type: 'ALLOW_PEOPLE', people: [VIEWER] }, assessmentWithFaces(1), ctx()).status).toBe('SATISFIED');
  });

  it('FR-15 at the edge: ALLOW_PEOPLE without the viewer is NOT_ALLOWED_PERSON, even when the camera cannot answer', () => {
    const r: Restriction = { type: 'ALLOW_PEOPLE', people: ['alice@example.com'] };
    expect(evaluateRestriction(r, assessmentWithFaces(1), ctx())).toEqual({ type: 'ALLOW_PEOPLE', status: 'UNSATISFIED', reason: 'NOT_ALLOWED_PERSON' });
    expect(evaluateRestriction(r, withCamera('denied'), ctx()).reason).toBe('NOT_ALLOWED_PERSON');
    expect(evaluateRestriction(r, assessmentWithFaces(0), ctx()).reason).toBe('NOT_ALLOWED_PERSON');
  });

  it('FR-19: ALLOW_PEOPLE with the viewer in the list but a second face is TOO_MANY_FACES', () => {
    expect(evaluateRestriction({ type: 'ALLOW_PEOPLE', people: [VIEWER] }, assessmentWithFaces(2), ctx()).reason).toBe('TOO_MANY_FACES');
  });

  it('FR-23: DENY_PEOPLE with the viewer in the list is DENIED_PERSON, even when the camera cannot answer', () => {
    const r: Restriction = { type: 'DENY_PEOPLE', people: [VIEWER] };
    expect(evaluateRestriction(r, assessmentWithFaces(1), ctx())).toEqual({ type: 'DENY_PEOPLE', status: 'UNSATISFIED', reason: 'DENIED_PERSON' });
    expect(evaluateRestriction(r, withCamera('obstructed'), ctx()).reason).toBe('DENIED_PERSON');
  });

  it('FR-20: DENY_PEOPLE without the viewer in the list and one face is satisfied', () => {
    expect(evaluateRestriction({ type: 'DENY_PEOPLE', people: ['eve@example.com'] }, assessmentWithFaces(1), ctx()).status).toBe('SATISFIED');
  });

  it('FR-20: MAX_VIEWERS max 2 with sessionMaxFaces 2 and one face now is satisfied', () => {
    expect(evaluateRestriction({ type: 'MAX_VIEWERS', max: 2 }, assessmentWithFaces(1), ctx({ sessionMaxFaces: 2 })).status).toBe('SATISFIED');
  });

  it('FR-23: MAX_VIEWERS max 2 with sessionMaxFaces 3 stays unsatisfied, even with no face in frame now', () => {
    const r: Restriction = { type: 'MAX_VIEWERS', max: 2 };
    expect(evaluateRestriction(r, assessmentWithFaces(1), ctx({ sessionMaxFaces: 3 })))
      .toEqual({ type: 'MAX_VIEWERS', status: 'UNSATISFIED', reason: 'TOO_MANY_FACES' });
    expect(evaluateRestriction(r, assessmentWithFaces(0), ctx({ sessionMaxFaces: 3 })).reason).toBe('TOO_MANY_FACES');
    expect(evaluateRestriction(r, withCamera('denied'), ctx({ sessionMaxFaces: 3 })).reason).toBe('TOO_MANY_FACES');
  });

  it('FR-19: MAX_VIEWERS counts the current frame even before the session maximum catches up', () => {
    expect(evaluateRestriction({ type: 'MAX_VIEWERS', max: 2 }, assessmentWithFaces(3), ctx({ sessionMaxFaces: 0 })).reason).toBe('TOO_MANY_FACES');
  });

  it('VIEW_TOGETHER is UNSATISFIED NOT_IMPLEMENTED (deferred, needs face recognition)', () => {
    expect(evaluateRestriction({ type: 'VIEW_TOGETHER', people: [VIEWER, 'alice@example.com'] }, assessmentWithFaces(2), ctx()))
      .toEqual({ type: 'VIEW_TOGETHER', status: 'UNSATISFIED', reason: 'NOT_IMPLEMENTED' });
  });
});

describe('evaluateRestriction: location, display, recording', () => {
  it('FR-20: ALLOWED_LOCATION inside the fence by more than the accuracy radius is satisfied', () => {
    expect(evaluateRestriction(FENCE, at(0, 10), ctx())).toEqual({ type: 'ALLOWED_LOCATION', status: 'SATISFIED', reason: 'OK' });
  });

  it('FR-23: ALLOWED_LOCATION outside the fence by more than the accuracy radius is WRONG_LOCATION', () => {
    expect(evaluateRestriction(FENCE, at(0.01, 10), ctx())).toEqual({ type: 'ALLOWED_LOCATION', status: 'UNSATISFIED', reason: 'WRONG_LOCATION' });
  });

  it('FR-21: ALLOWED_LOCATION whose accuracy circle straddles the fence is UNKNOWN', () => {
    expect(evaluateRestriction(FENCE, at(0.0008, 30), ctx())).toEqual({ type: 'ALLOWED_LOCATION', status: 'UNKNOWN', reason: 'WRONG_LOCATION' });
  });

  it.each([
    ['missing', undefined],
    ['negative', -5],
    ['NaN', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
  ] as const)('NFR-21: ALLOWED_LOCATION with %s accuracy is UNKNOWN LOCATION_UNAVAILABLE, never a perfect fix', (_label, accuracyM) => {
    expect(evaluateRestriction(FENCE, at(0, accuracyM), ctx())).toEqual({ type: 'ALLOWED_LOCATION', status: 'UNKNOWN', reason: 'LOCATION_UNAVAILABLE' });
  });

  it('NFR-21: ALLOWED_LOCATION with a non-finite coordinate is UNKNOWN LOCATION_UNAVAILABLE', () => {
    const sa = assessmentWithFaces(1, { location: { status: 'ok', lat: Number.NaN, lon: HOME.lon, accuracyM: 5 } });
    expect(evaluateRestriction(FENCE, sa, ctx()).reason).toBe('LOCATION_UNAVAILABLE');
  });

  it('NFR-21: ALLOWED_LOCATION denied, unavailable, unsupported or not assessed is UNKNOWN', () => {
    const denied = assessmentWithFaces(1, { location: { status: 'denied' } });
    expect(evaluateRestriction(FENCE, denied, ctx())).toEqual({ type: 'ALLOWED_LOCATION', status: 'UNKNOWN', reason: 'LOCATION_DENIED' });
    for (const status of ['unavailable', 'unsupported'] as const) {
      expect(evaluateRestriction(FENCE, assessmentWithFaces(1, { location: { status } }), ctx()).reason).toBe('LOCATION_UNAVAILABLE');
    }
    expect(evaluateRestriction(FENCE, assessmentWithFaces(1), ctx())).toEqual({ type: 'ALLOWED_LOCATION', status: 'UNKNOWN', reason: 'LOCATION_UNAVAILABLE' });
  });

  it('NFR-21: NO_EXT_DISPLAY unsupported, denied or not assessed is UNKNOWN DISPLAY_UNKNOWN', () => {
    const r: Restriction = { type: 'NO_EXT_DISPLAY' };
    for (const display of [{ status: 'unsupported' }, { status: 'denied' }, { status: 'ok' }] as const) {
      expect(evaluateRestriction(r, assessmentWithFaces(1, { display }), ctx())).toEqual({ type: 'NO_EXT_DISPLAY', status: 'UNKNOWN', reason: 'DISPLAY_UNKNOWN' });
    }
    expect(evaluateRestriction(r, assessmentWithFaces(1), ctx()).reason).toBe('DISPLAY_UNKNOWN');
  });

  it('FR-23: NO_EXT_DISPLAY with isExtended true is EXTERNAL_DISPLAY; false is satisfied', () => {
    const r: Restriction = { type: 'NO_EXT_DISPLAY' };
    expect(evaluateRestriction(r, assessmentWithFaces(1, { display: { status: 'ok', isExtended: true } }), ctx()))
      .toEqual({ type: 'NO_EXT_DISPLAY', status: 'UNSATISFIED', reason: 'EXTERNAL_DISPLAY' });
    expect(evaluateRestriction(r, assessmentWithFaces(1, { display: { status: 'ok', isExtended: false } }), ctx()).status).toBe('SATISFIED');
  });

  it('NO_EXT_RECORDING is ADVISORY and does not block display (SRS 1.2)', () => {
    const sa = withCamera('denied');
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, sa, ctx())).toEqual({ type: 'NO_EXT_RECORDING', status: 'ADVISORY', reason: 'ADVISORY_ONLY' });
    expect(evaluate(set({ type: 'NO_EXT_RECORDING' }), sa, ctx(), 0, 0).allow).toBe(true);
  });

  it('RECORD_SA without consent is CONSENT_REFUSED, whether refused or never asked', () => {
    const sa = assessmentWithFaces(1, { frameJpeg: FRAME });
    expect(evaluateRestriction({ type: 'RECORD_SA' }, sa, ctx({ recordSaConsent: false })))
      .toEqual({ type: 'RECORD_SA', status: 'UNSATISFIED', reason: 'CONSENT_REFUSED' });
    expect(evaluateRestriction({ type: 'RECORD_SA' }, sa, ctx()).reason).toBe('CONSENT_REFUSED');
  });

  it('RECORD_SA with consent, camera ok and a captured frame is satisfied', () => {
    expect(evaluateRestriction({ type: 'RECORD_SA' }, assessmentWithFaces(1, { frameJpeg: FRAME }), ctx({ recordSaConsent: true })))
      .toEqual({ type: 'RECORD_SA', status: 'SATISFIED', reason: 'OK' });
  });

  it('NFR-21: RECORD_SA with consent but no captured frame, or no camera, is UNKNOWN', () => {
    const consent = ctx({ recordSaConsent: true });
    expect(evaluateRestriction({ type: 'RECORD_SA' }, assessmentWithFaces(1), consent))
      .toEqual({ type: 'RECORD_SA', status: 'UNKNOWN', reason: 'CAMERA_UNAVAILABLE' });
    expect(evaluateRestriction({ type: 'RECORD_SA' }, assessmentWithFaces(1, { frameJpeg: new Uint8Array() }), consent).status).toBe('UNKNOWN');
    expect(evaluateRestriction({ type: 'RECORD_SA' }, withCamera('denied'), consent).reason).toBe('CAMERA_DENIED');
  });
});

describe('evaluate: the whole set', () => {
  const ALL_PASSING = set(
    { type: 'NUM_VIEWERS', max: 1 },
    { type: 'MAX_VIEWERS', max: 1 },
    { type: 'ALLOW_PEOPLE', people: [VIEWER] },
    { type: 'DENY_PEOPLE', people: ['eve@example.com'] },
    FENCE,
    { type: 'NO_EXT_RECORDING' },
    { type: 'NO_EXT_DISPLAY' },
    { type: 'RECORD_SA' },
  );
  const GOOD_SA = assessmentWithFaces(1, {
    location: { status: 'ok', ...HOME, accuracyM: 10 },
    display: { status: 'ok', isExtended: false },
    frameJpeg: FRAME,
  });
  const GOOD_CTX = ctx({ recordSaConsent: true });

  it('FR-20: allows only when every verdict is SATISFIED or ADVISORY', () => {
    const d = evaluate(ALL_PASSING, GOOD_SA, GOOD_CTX, 100, 150);
    expect(d.allow).toBe(true);
    expect(d.unmet).toEqual([]);
    expect(d.verdicts).toHaveLength(8);
  });

  it('FR-20, FR-23: one unmet restriction among many withholds display', () => {
    const d = evaluate(ALL_PASSING, { ...GOOD_SA, display: { status: 'ok', isExtended: true } }, GOOD_CTX, 0, 0);
    expect(d.allow).toBe(false);
    expect(d.unmet).toEqual(['NO_EXT_DISPLAY']);
  });

  it('FR-21, NFR-21: an UNKNOWN verdict alone withholds display', () => {
    const d = evaluate(set({ type: 'NUM_VIEWERS', max: 1 }), withCamera('stale'), ctx(), 0, 0);
    expect(d.allow).toBe(false);
    expect(d.unmet).toEqual(['NUM_VIEWERS']);
  });

  it('FR-01: unmet lists UNSATISFIED and UNKNOWN types in RESTRICTION_TYPES order, whatever the set order', () => {
    const reversed = set(
      { type: 'RECORD_SA' },
      { type: 'NO_EXT_DISPLAY' },
      { type: 'NO_EXT_RECORDING' },
      FENCE,
      { type: 'VIEW_TOGETHER', people: [VIEWER] },
      { type: 'NUM_VIEWERS', max: 1 },
    );
    const d = evaluate(reversed, withCamera('denied'), ctx({ recordSaConsent: false }), 0, 0);
    expect(d.unmet).toEqual(['NUM_VIEWERS', 'VIEW_TOGETHER', 'ALLOWED_LOCATION', 'NO_EXT_DISPLAY', 'RECORD_SA']);
    expect(d.verdicts.map((v) => v.type)).toEqual(reversed.restrictions.map((r) => r.type));
  });

  it('NFR-01 instrumentation: latencyMs is now minus startedAt and at is now', () => {
    const d = evaluate(ALL_PASSING, GOOD_SA, GOOD_CTX, 1_000.25, 1_137.75);
    expect(d.latencyMs).toBe(137.5);
    expect(d.at).toBe(1_137.75);
  });

  it('NFR-22: every check runs locally, so being offline changes no verdict', () => {
    const cases: SituationalAssessment[] = [GOOD_SA, assessmentWithFaces(2), withCamera('denied'), assessmentWithFaces(0)];
    const everything = set(...ALL_PASSING.restrictions, { type: 'VIEW_TOGETHER', people: [VIEWER] });
    for (const sa of cases) {
      const on = evaluate(everything, sa, { ...GOOD_CTX, online: true }, 0, 1);
      const off = evaluate(everything, sa, { ...GOOD_CTX, online: false }, 0, 1);
      expect(off).toEqual(on);
    }
  });
});

describe('haversineM', () => {
  it('is zero for the same point and about 111.195 km per degree of latitude', () => {
    expect(haversineM(HOME.lat, HOME.lon, HOME.lat, HOME.lon)).toBe(0);
    expect(Math.abs(haversineM(0, 0, 1, 0) - 111_195)).toBeLessThan(1);
  });
});

describe('summarize', () => {
  it('NFR-23: carries counts, top score, location and display, never boxes or a frame', () => {
    const sa = assessmentWithFaces(0, {
      camera: {
        status: 'ok',
        faces: [
          { score: 0.92, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
          { score: 0.3, box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 } },
        ],
        frame: { width: 640, height: 480 },
        inferenceMs: 9,
      },
      location: { status: 'ok', lat: 1, lon: 2, accuracyM: 3 },
      display: { status: 'ok', isExtended: true },
      frameJpeg: FRAME,
    });
    const s = summarize(sa, 0.5);
    expect(s).toEqual({
      at: sa.at,
      faceCount: 1,
      topScore: 0.92,
      location: { status: 'ok', lat: 1, lon: 2, accuracyM: 3 },
      displayExtended: true,
    });
    expect(JSON.stringify(s)).not.toMatch(/box|frame/i);
  });

  it('has a null top score with no face, and omits location and display keys that were not assessed', () => {
    const s = summarize(assessmentWithFaces(0, { location: { status: 'denied' } }), 0.5);
    expect(s.topScore).toBeNull();
    expect(s.location).toEqual({ status: 'denied' });
    expect(Object.keys(s.location ?? {})).toEqual(['status']);
    expect('displayExtended' in s).toBe(false);
  });
});
