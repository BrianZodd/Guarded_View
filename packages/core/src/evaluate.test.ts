import { describe, expect, it } from 'vitest';
import { evaluate, evaluateRestriction, haversineM, startTally, summarize, tallyViewers } from './evaluate.ts';
import { assessmentWithFaces } from './fakes.ts';
import type { CameraStatus, DisplayAssessment, ObjectDetection, SituationalAssessment } from './assessment.ts';
import type { EvaluationContext, ViewerTally } from './decision.ts';
import type { Restriction, RestrictionSet } from './restrictions.ts';

const VIEWER = 'bob@example.com';

const ctx = (over: Partial<EvaluationContext> = {}): EvaluationContext => ({
  viewerId: VIEWER,
  viewerTally: { total: 0, lastCount: 0 },
  online: true,
  faceScoreThreshold: 0.5,
  objectScoreThreshold: 0.5,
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

const seeing = (...detections: ObjectDetection[]): SituationalAssessment =>
  assessmentWithFaces(1, { objects: { status: 'ok', detections } });

// FAU Boca Raton, roughly. 0.0008 degrees of latitude is about 89 m; 0.01 degrees is about 1.1 km.
const HOME = { lat: 26.3725, lon: -80.1016 };
const FENCE: Restriction = { type: 'ALLOWED_LOCATION', ...HOME, radiusM: 100 };
const at = (dLat: number, accuracyM?: number): SituationalAssessment =>
  assessmentWithFaces(1, {
    location: { status: 'ok', lat: HOME.lat + dLat, lon: HOME.lon, ...(accuracyM !== undefined ? { accuracyM } : {}) },
  });

const FRAME = new Uint8Array([0xff, 0xd8, 0xff]);
const ONE_INTERNAL_SCREEN: DisplayAssessment = { status: 'ok', isExtended: false, screens: [{ isInternal: true }] };

describe('evaluateRestriction: camera-based restrictions', () => {
  it('FR-20, claim 4: one face under NUM_VIEWERS max 1 is satisfied', () => {
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, assessmentWithFaces(1), ctx()))
      .toEqual({ type: 'NUM_VIEWERS', status: 'SATISFIED', reason: 'OK' });
  });

  it('FR-19, FR-23: two faces under NUM_VIEWERS max 1 is TOO_MANY_FACES', () => {
    expect(evaluateRestriction({ type: 'NUM_VIEWERS', max: 1 }, assessmentWithFaces(2), ctx()))
      .toEqual({ type: 'NUM_VIEWERS', status: 'UNSATISFIED', reason: 'TOO_MANY_FACES' });
  });

  it('FR-21, col. 8 ll. 5-16: no face in frame is not a viewing attempt, so UNKNOWN NO_FACE', () => {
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
        { type: 'NO_EXT_RECORDING' },
      ];
      for (const r of rules) {
        expect(evaluateRestriction(r, withCamera(status), ctx())).toEqual({ type: r.type, status: 'UNKNOWN', reason: 'CAMERA_UNAVAILABLE' });
      }
    },
  );

  it('FR-20, claim 5: ALLOW_PEOPLE with the viewer in the list and one face is satisfied', () => {
    expect(evaluateRestriction({ type: 'ALLOW_PEOPLE', people: [VIEWER] }, assessmentWithFaces(1), ctx()).status).toBe('SATISFIED');
  });

  it('FR-15 at the edge: ALLOW_PEOPLE without the viewer is NOT_ALLOWED_PERSON, even when the camera cannot answer', () => {
    const r: Restriction = { type: 'ALLOW_PEOPLE', people: ['alice@example.com'] };
    expect(evaluateRestriction(r, assessmentWithFaces(1), ctx())).toEqual({ type: 'ALLOW_PEOPLE', status: 'UNSATISFIED', reason: 'NOT_ALLOWED_PERSON' });
    expect(evaluateRestriction(r, withCamera('denied'), ctx()).reason).toBe('NOT_ALLOWED_PERSON');
    expect(evaluateRestriction(r, assessmentWithFaces(0), ctx()).reason).toBe('NOT_ALLOWED_PERSON');
  });

  it('FR-19: ALLOW_PEOPLE with the viewer in the list but a second, unidentified face is TOO_MANY_FACES', () => {
    expect(evaluateRestriction({ type: 'ALLOW_PEOPLE', people: [VIEWER] }, assessmentWithFaces(2), ctx()).reason).toBe('TOO_MANY_FACES');
  });

  it('FR-23, claim 6: DENY_PEOPLE with the viewer in the list is DENIED_PERSON, even when the camera cannot answer', () => {
    const r: Restriction = { type: 'DENY_PEOPLE', people: [VIEWER] };
    expect(evaluateRestriction(r, assessmentWithFaces(1), ctx())).toEqual({ type: 'DENY_PEOPLE', status: 'UNSATISFIED', reason: 'DENIED_PERSON' });
    expect(evaluateRestriction(r, withCamera('obstructed'), ctx()).reason).toBe('DENIED_PERSON');
  });

  it('FR-20, claim 6: DENY_PEOPLE without the viewer in the list and one face is satisfied', () => {
    expect(evaluateRestriction({ type: 'DENY_PEOPLE', people: ['eve@example.com'] }, assessmentWithFaces(1), ctx()).status).toBe('SATISFIED');
  });

  it('VIEW_TOGETHER is UNSATISFIED NOT_IMPLEMENTED (deferred, claim 7 needs face recognition)', () => {
    expect(evaluateRestriction({ type: 'VIEW_TOGETHER', people: [VIEWER, 'alice@example.com'] }, assessmentWithFaces(2), ctx()))
      .toEqual({ type: 'VIEW_TOGETHER', status: 'UNSATISFIED', reason: 'NOT_IMPLEMENTED' });
  });
});

describe('MAX_VIEWERS: the running total of patent restriction (2)', () => {
  const MAX2: Restriction = { type: 'MAX_VIEWERS', max: 2 };
  const tally = (total: number, lastCount: number): ViewerTally => ({ total, lastCount });

  it('FR-20: one earlier viewer still present and one face now is satisfied', () => {
    expect(evaluateRestriction(MAX2, assessmentWithFaces(1), ctx({ viewerTally: tally(1, 1) })))
      .toEqual({ type: 'MAX_VIEWERS', status: 'SATISFIED', reason: 'OK' });
    expect(evaluateRestriction(MAX2, assessmentWithFaces(1), ctx({ viewerTally: tally(2, 1) })).status).toBe('SATISFIED');
  });

  it('FR-23, col. 6 ll. 12-17: a total already over the maximum stays unsatisfied, even with no face or no camera', () => {
    for (const sa of [assessmentWithFaces(1), assessmentWithFaces(0), withCamera('denied')]) {
      expect(evaluateRestriction(MAX2, sa, ctx({ viewerTally: tally(3, 1) })))
        .toEqual({ type: 'MAX_VIEWERS', status: 'UNSATISFIED', reason: 'VIEWER_LIMIT_REACHED' });
    }
  });

  it('FR-19: a person joining pushes the running total over the maximum on this tick', () => {
    expect(evaluateRestriction(MAX2, assessmentWithFaces(2), ctx({ viewerTally: tally(2, 1) })).reason).toBe('VIEWER_LIMIT_REACHED');
    expect(evaluateRestriction(MAX2, assessmentWithFaces(3), ctx()).reason).toBe('VIEWER_LIMIT_REACHED');
  });

  it('NFR-21: no confident face with the total under the maximum is UNKNOWN NO_FACE', () => {
    expect(evaluateRestriction(MAX2, assessmentWithFaces(0), ctx({ viewerTally: tally(1, 1) })).reason).toBe('NO_FACE');
  });

  it('col. 6 ll. 7-12: people who view at different times add up, not just the most at once', () => {
    let t = startTally(0);
    for (const n of [1, 2, 1, 2]) t = tallyViewers(t, assessmentWithFaces(n), 0.5);
    expect(t).toEqual({ total: 3, lastCount: 2 });
    expect(evaluateRestriction(MAX2, assessmentWithFaces(2), ctx({ viewerTally: t })).status).toBe('UNSATISFIED');
  });

  it('looking away (a zero-face tick) or a camera gap does not count the same viewer twice', () => {
    let t = startTally(0);
    t = tallyViewers(t, assessmentWithFaces(1), 0.5);
    t = tallyViewers(t, assessmentWithFaces(0), 0.5);
    t = tallyViewers(t, withCamera('obstructed'), 0.5);
    t = tallyViewers(t, assessmentWithFaces(1), 0.5);
    expect(t).toEqual({ total: 1, lastCount: 1 });
  });

  it('only confident faces count toward the total', () => {
    expect(tallyViewers(startTally(0), withScores(0.9, 0.2), 0.5)).toEqual({ total: 1, lastCount: 1 });
  });

  it('patent (2), different times: a total persisted from an earlier open resumes with its holder present', () => {
    expect(startTally(0)).toEqual({ total: 0, lastCount: 0 });
    expect(startTally(2)).toEqual({ total: 2, lastCount: 1 });
    expect(tallyViewers(startTally(1), assessmentWithFaces(1), 0.5)).toEqual({ total: 1, lastCount: 1 });
    expect(evaluateRestriction(MAX2, assessmentWithFaces(2), ctx({ viewerTally: startTally(2) })).reason).toBe('VIEWER_LIMIT_REACHED');
  });

  it('NFR-21: a corrupt persisted total refuses to start rather than resetting to zero', () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => startTally(bad)).toThrow(RangeError);
  });
});

describe('evaluateRestriction: location, recording devices, display, recording SA', () => {
  it('FR-20, claim 8: ALLOWED_LOCATION inside the fence by more than the accuracy radius is satisfied', () => {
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

  it('FR-20, claim 9: NO_EXT_RECORDING with no recording device in view is satisfied', () => {
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, seeing({ label: 'cup', score: 0.95 }), ctx()))
      .toEqual({ type: 'NO_EXT_RECORDING', status: 'SATISFIED', reason: 'OK' });
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, seeing(), ctx()).status).toBe('SATISFIED');
  });

  it('FR-23, claim 9: a cell phone in view at or above the threshold is RECORDING_DEVICE', () => {
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, seeing({ label: 'cell phone', score: 0.5 }), ctx()))
      .toEqual({ type: 'NO_EXT_RECORDING', status: 'UNSATISFIED', reason: 'RECORDING_DEVICE' });
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, seeing({ label: 'cell phone', score: 0.49 }), ctx()).status).toBe('SATISFIED');
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, seeing({ label: 'cell phone', score: 0.3 }), ctx({ objectScoreThreshold: 0.25 })).reason)
      .toBe('RECORDING_DEVICE');
  });

  it('FR-23, NFR-21: a phone the detector labels "remote" (held up back first) is RECORDING_DEVICE', () => {
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, seeing({ label: 'remote', score: 0.6 }), ctx()).reason)
      .toBe('RECORDING_DEVICE');
  });

  it('NFR-21: NO_EXT_RECORDING without an object check, or with the detector unavailable, is UNKNOWN', () => {
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, assessmentWithFaces(1), ctx()))
      .toEqual({ type: 'NO_EXT_RECORDING', status: 'UNKNOWN', reason: 'RECORDING_CHECK_UNAVAILABLE' });
    const down = assessmentWithFaces(1, { objects: { status: 'unavailable', detections: [] } });
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, down, ctx()).reason).toBe('RECORDING_CHECK_UNAVAILABLE');
    expect(evaluateRestriction({ type: 'NO_EXT_RECORDING' }, withCamera('denied'), ctx()).reason).toBe('CAMERA_DENIED');
  });

  it('FR-20, claim 10: NO_EXT_DISPLAY with one built-in screen and no extended desktop is satisfied', () => {
    expect(evaluateRestriction({ type: 'NO_EXT_DISPLAY' }, assessmentWithFaces(1, { display: ONE_INTERNAL_SCREEN }), ctx()))
      .toEqual({ type: 'NO_EXT_DISPLAY', status: 'SATISFIED', reason: 'OK' });
  });

  it('FR-23, claim 10: an extended desktop or a second screen is EXTERNAL_DISPLAY, even without screen details', () => {
    const r: Restriction = { type: 'NO_EXT_DISPLAY' };
    const cases: DisplayAssessment[] = [
      { status: 'ok', isExtended: true },
      { status: 'denied', isExtended: true },
      { status: 'ok', isExtended: false, screens: [{ isInternal: true }, { isInternal: false }] },
    ];
    for (const display of cases) {
      expect(evaluateRestriction(r, assessmentWithFaces(1, { display }), ctx())).toEqual({ type: 'NO_EXT_DISPLAY', status: 'UNSATISFIED', reason: 'EXTERNAL_DISPLAY' });
    }
  });

  it('NFR-21, claim 10: a lone screen that is not the built-in panel could be a projector, so UNKNOWN', () => {
    const lone: DisplayAssessment = { status: 'ok', isExtended: false, screens: [{ isInternal: false }] };
    expect(evaluateRestriction({ type: 'NO_EXT_DISPLAY' }, assessmentWithFaces(1, { display: lone }), ctx()))
      .toEqual({ type: 'NO_EXT_DISPLAY', status: 'UNKNOWN', reason: 'DISPLAY_UNKNOWN' });
  });

  it('NFR-21: NO_EXT_DISPLAY without screen details, unsupported, denied or not assessed is UNKNOWN DISPLAY_UNKNOWN', () => {
    const r: Restriction = { type: 'NO_EXT_DISPLAY' };
    const cases: DisplayAssessment[] = [
      { status: 'ok', isExtended: false },
      { status: 'ok' },
      { status: 'unsupported' },
      { status: 'denied', isExtended: false },
      { status: 'ok', isExtended: false, screens: [] },
      { status: 'denied', isExtended: false, screens: [{ isInternal: true }] },
      { status: 'ok', screens: [{ isInternal: true }] },
    ];
    for (const display of cases) {
      expect(evaluateRestriction(r, assessmentWithFaces(1, { display }), ctx())).toEqual({ type: 'NO_EXT_DISPLAY', status: 'UNKNOWN', reason: 'DISPLAY_UNKNOWN' });
    }
    expect(evaluateRestriction(r, assessmentWithFaces(1), ctx()).reason).toBe('DISPLAY_UNKNOWN');
  });

  it('claim 11: RECORD_SA without consent is CONSENT_REFUSED, whether refused or never asked', () => {
    const sa = assessmentWithFaces(1, { frameJpeg: FRAME });
    expect(evaluateRestriction({ type: 'RECORD_SA' }, sa, ctx({ recordSaConsent: false })))
      .toEqual({ type: 'RECORD_SA', status: 'UNSATISFIED', reason: 'CONSENT_REFUSED' });
    expect(evaluateRestriction({ type: 'RECORD_SA' }, sa, ctx()).reason).toBe('CONSENT_REFUSED');
  });

  it('claim 11: RECORD_SA with consent, camera enabled and usable, and a captured frame is satisfied', () => {
    expect(evaluateRestriction({ type: 'RECORD_SA' }, assessmentWithFaces(1, { frameJpeg: FRAME }), ctx({ recordSaConsent: true })))
      .toEqual({ type: 'RECORD_SA', status: 'SATISFIED', reason: 'OK' });
  });

  it('NFR-21, claim 11: RECORD_SA with consent but no captured frame, or a camera that is not usable, is UNKNOWN', () => {
    const consent = ctx({ recordSaConsent: true });
    expect(evaluateRestriction({ type: 'RECORD_SA' }, assessmentWithFaces(1), consent))
      .toEqual({ type: 'RECORD_SA', status: 'UNKNOWN', reason: 'CAMERA_UNAVAILABLE' });
    expect(evaluateRestriction({ type: 'RECORD_SA' }, assessmentWithFaces(1, { frameJpeg: new Uint8Array() }), consent).status).toBe('UNKNOWN');
    expect(evaluateRestriction({ type: 'RECORD_SA' }, withCamera('obstructed'), consent).reason).toBe('CAMERA_UNAVAILABLE');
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
    display: ONE_INTERNAL_SCREEN,
    objects: { status: 'ok', detections: [] },
    frameJpeg: FRAME,
  });
  const GOOD_CTX = ctx({ recordSaConsent: true });

  it('FR-20, claim 1 step 5(i): allows only when every verdict is SATISFIED', () => {
    const d = evaluate(ALL_PASSING, GOOD_SA, GOOD_CTX, 100, 150);
    expect(d.allow).toBe(true);
    expect(d.unmet).toEqual([]);
    expect(d.verdicts).toHaveLength(8);
    expect(d.verdicts.every((v) => v.status === 'SATISFIED')).toBe(true);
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

  it('claim 1 step 5(ii), patent 736: an empty set left by the source removing everything allows', () => {
    expect(evaluate(set(), withCamera('denied'), ctx(), 0, 0)).toMatchObject({ allow: true, unmet: [], verdicts: [] });
  });

  it('FR-01, patent 726: unmet lists UNSATISFIED and UNKNOWN types in RESTRICTION_TYPES order, whatever the set order', () => {
    const reversed = set(
      { type: 'RECORD_SA' },
      { type: 'NO_EXT_DISPLAY' },
      { type: 'NO_EXT_RECORDING' },
      FENCE,
      { type: 'VIEW_TOGETHER', people: [VIEWER] },
      { type: 'NUM_VIEWERS', max: 1 },
    );
    const d = evaluate(reversed, withCamera('denied'), ctx({ recordSaConsent: false }), 0, 0);
    expect(d.unmet).toEqual(['NUM_VIEWERS', 'VIEW_TOGETHER', 'ALLOWED_LOCATION', 'NO_EXT_RECORDING', 'NO_EXT_DISPLAY', 'RECORD_SA']);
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
  it('NFR-23: carries counts, top score, location and display, never boxes, object labels or a frame', () => {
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
      objects: { status: 'ok', detections: [{ label: 'cell phone', score: 0.8 }] },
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
    expect(JSON.stringify(s)).not.toMatch(/box|frame|phone/i);
  });

  it('has a null top score with no face, and omits location and display keys that were not assessed', () => {
    const s = summarize(assessmentWithFaces(0, { location: { status: 'denied' } }), 0.5);
    expect(s.topScore).toBeNull();
    expect(s.location).toEqual({ status: 'denied' });
    expect(Object.keys(s.location ?? {})).toEqual(['status']);
    expect('displayExtended' in s).toBe(false);
  });
});
