import { describe, expect, it } from 'vitest';
import { evaluate } from './evaluate.ts';
import { assessmentWithFaces } from './fakes.ts';
import { RESTRICTION_TYPES, type Restriction, type RestrictionSet } from './restrictions.ts';
import type { DisplayAssessment, SituationalAssessment } from './assessment.ts';
import type { EvaluationContext } from './decision.ts';

// WBS 14.3 / M14: the nine restriction types enforced together. Single-restriction behaviour is in
// evaluate.test.ts; these tests prove a set is allowed only when every member is SATISFIED and that
// one failing or uncertain member conceals the whole package (FR-20, FR-21, FR-23, claim 1 step 5).

const VIEWER = 'bob@example.com';
const ctx = (over: Partial<EvaluationContext> = {}): EvaluationContext => ({
  viewerId: VIEWER,
  viewerTally: { total: 0, lastCount: 0 },
  recordSaConsent: true,
  online: true,
  faceScoreThreshold: 0.5,
  objectScoreThreshold: 0.5,
  ...over,
});
const set = (...restrictions: Restriction[]): RestrictionSet => ({ version: 1, restrictions });

const HOME = { lat: 26.3725, lon: -80.1016 };
const ONE_INTERNAL: DisplayAssessment = { status: 'ok', isExtended: false, screens: [{ isInternal: true }] };
const FRAME = new Uint8Array([0xff, 0xd8, 0xff]);

/** One confident viewer, at HOME, on the built-in screen, no phone in view, frame captured. */
const clean = (over: Partial<SituationalAssessment> = {}, faces = 1): SituationalAssessment =>
  assessmentWithFaces(faces, {
    location: { status: 'ok', lat: HOME.lat, lon: HOME.lon, accuracyM: 10 },
    display: ONE_INTERNAL,
    objects: { status: 'ok', detections: [] },
    frameJpeg: FRAME,
    ...over,
  });

/** Every implemented type (all but VIEW_TOGETHER), in RESTRICTION_TYPES order. */
const EIGHT: Restriction[] = [
  { type: 'NUM_VIEWERS', max: 1 },
  { type: 'MAX_VIEWERS', max: 3 },
  { type: 'ALLOW_PEOPLE', people: [VIEWER] },
  { type: 'DENY_PEOPLE', people: ['mallory@example.com'] },
  { type: 'ALLOWED_LOCATION', ...HOME, radiusM: 100 },
  { type: 'NO_EXT_RECORDING' },
  { type: 'NO_EXT_DISPLAY' },
  { type: 'RECORD_SA' },
];

const decide = (rs: Restriction[], sa: SituationalAssessment, c = ctx()) => evaluate(set(...rs), sa, c, 0, 0);

describe('M14: all eight implemented restriction types together', () => {
  it('FR-20, claim 1 step 5(i): every condition met allows display, with one SATISFIED verdict per restriction', () => {
    const d = decide(EIGHT, clean());
    expect(d.allow).toBe(true);
    expect(d.unmet).toEqual([]);
    expect(d.verdicts.map((v) => v.type)).toEqual(EIGHT.map((r) => r.type));
    expect(d.verdicts.every((v) => v.status === 'SATISFIED')).toBe(true);
  });

  const failures: [string, SituationalAssessment, Partial<EvaluationContext>, string[]][] = [
    ['a second person in frame', clean({}, 2), {}, ['NUM_VIEWERS', 'ALLOW_PEOPLE', 'DENY_PEOPLE']],
    ['a viewer who is not on the allow list', clean(), { viewerId: 'carol@example.com' }, ['ALLOW_PEOPLE']],
    ['a viewer on the deny list', clean(), { viewerId: 'mallory@example.com' }, ['ALLOW_PEOPLE', 'DENY_PEOPLE']],
    ['the viewer total already over the limit', clean(), { viewerTally: { total: 4, lastCount: 1 } }, ['MAX_VIEWERS']],
    ['a location about 1.1 km away', clean({ location: { status: 'ok', lat: HOME.lat + 0.01, lon: HOME.lon, accuracyM: 10 } }), {}, ['ALLOWED_LOCATION']],
    ['a phone in view of the camera', clean({ objects: { status: 'ok', detections: [{ label: 'cell phone', score: 0.9 }] } }), {}, ['NO_EXT_RECORDING']],
    ['an extended desktop', clean({ display: { status: 'ok', isExtended: true, screens: [{ isInternal: true }, { isInternal: false }] } }), {}, ['NO_EXT_DISPLAY']],
    ['RECORD_SA consent refused', clean(), { recordSaConsent: false }, ['RECORD_SA']],
  ];

  for (const [what, sa, over, unmet] of failures) {
    it(`FR-19, FR-23: ${what} conceals and names exactly the unmet restrictions`, () => {
      const d = decide(EIGHT, sa, ctx(over));
      expect(d.allow).toBe(false);
      expect(d.unmet).toEqual(unmet);
    });
  }

  it('FR-21, NFR-21: a denied camera makes every camera restriction UNKNOWN and conceals, even with everything else met', () => {
    const sa = clean({ camera: { status: 'denied', faces: [], frame: { width: 640, height: 480 }, inferenceMs: 0 } });
    const d = decide(EIGHT, sa);
    expect(d.allow).toBe(false);
    const unknown = d.verdicts.filter((v) => v.status === 'UNKNOWN').map((v) => v.type);
    expect(unknown).toEqual(['NUM_VIEWERS', 'MAX_VIEWERS', 'ALLOW_PEOPLE', 'DENY_PEOPLE', 'NO_EXT_RECORDING', 'RECORD_SA']);
    expect(d.verdicts.find((v) => v.type === 'ALLOWED_LOCATION')?.status).toBe('SATISFIED');
    expect(d.verdicts.find((v) => v.type === 'NO_EXT_DISPLAY')?.status).toBe('SATISFIED');
  });

  it('FR-21, NFR-21: location unavailable alone is enough to conceal a set whose other members are met', () => {
    const d = decide(EIGHT, clean({ location: { status: 'unavailable' } }));
    expect(d.allow).toBe(false);
    expect(d.unmet).toEqual(['ALLOWED_LOCATION']);
  });

  it('unmet is reported in RESTRICTION_TYPES order whatever order the sender authored the set in', () => {
    const reversed = [...EIGHT].reverse();
    const sa = clean({ display: { status: 'ok', isExtended: true, screens: [] } }, 2);
    const d = decide(reversed, sa);
    expect(d.unmet).toEqual(['NUM_VIEWERS', 'ALLOW_PEOPLE', 'DENY_PEOPLE', 'NO_EXT_DISPLAY']);
  });
});

describe('M14: VIEW_TOGETHER inside a set', () => {
  it('is defined as one of the nine patent types', () => {
    expect(RESTRICTION_TYPES).toHaveLength(9);
    expect(RESTRICTION_TYPES).toContain('VIEW_TOGETHER');
  });

  it('FR-23: adding VIEW_TOGETHER to an otherwise satisfied set conceals with NOT_IMPLEMENTED (fail closed until face recognition exists)', () => {
    const d = decide([...EIGHT, { type: 'VIEW_TOGETHER', people: [VIEWER, 'alice@example.com'] }], clean());
    expect(d.allow).toBe(false);
    expect(d.unmet).toEqual(['VIEW_TOGETHER']);
    expect(d.verdicts.find((v) => v.type === 'VIEW_TOGETHER')).toMatchObject({ status: 'UNSATISFIED', reason: 'NOT_IMPLEMENTED' });
  });
});
