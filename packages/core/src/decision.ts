import type { RestrictionType } from './restrictions.ts';

/**
 * SS3 vocabulary. A Verdict is the engine's answer for one restriction; an AccessDecision is the
 * answer for the whole set. The viewer state machine consumes AccessDecisions and nothing else.
 */

export type VerdictStatus =
  | 'SATISFIED' // patent claims 4-11: the condition holds
  | 'UNSATISFIED' // the condition is known not to hold
  | 'UNKNOWN' // cannot be determined: resolves to conceal (FR-21, NFR-21)
  | 'ADVISORY'; // declared and shown, not enforced (NO_EXT_RECORDING per SRS 1.2)

export type VerdictReason =
  | 'OK'
  | 'CAMERA_DENIED'
  | 'CAMERA_UNAVAILABLE'
  | 'NO_FACE'
  | 'TOO_MANY_FACES'
  | 'NOT_ALLOWED_PERSON'
  | 'DENIED_PERSON'
  | 'LOCATION_DENIED'
  | 'LOCATION_UNAVAILABLE'
  | 'WRONG_LOCATION'
  | 'EXTERNAL_DISPLAY'
  | 'DISPLAY_UNKNOWN'
  | 'CONSENT_REFUSED'
  | 'NOT_IMPLEMENTED'
  | 'OFFLINE'
  | 'ADVISORY_ONLY';

export interface Verdict {
  type: RestrictionType;
  status: VerdictStatus;
  reason: VerdictReason;
}

export interface AccessDecision {
  at: number;
  /** True only when every verdict is SATISFIED or ADVISORY (FR-20). */
  allow: boolean;
  verdicts: Verdict[];
  /** Types whose verdict is UNSATISFIED or UNKNOWN, in RESTRICTION_TYPES order. Feeds FR-01. */
  unmet: RestrictionType[];
  /** Milliseconds from assessment start to this decision (NFR-01). */
  latencyMs: number;
}

/** Facts the engine needs that are not sensor data. Supplied by SS1 (identity) and SS3 (session). */
export interface EvaluationContext {
  /** Authenticated account id of the person holding the device (FR-14). */
  viewerId: string;
  /** Highest face count seen so far this session, before this tick. Feeds MAX_VIEWERS. */
  sessionMaxFaces: number;
  /** Whether the recipient agreed to RECORD_SA at open time. undefined when not asked. */
  recordSaConsent?: boolean;
  /** navigator.onLine or equivalent (NFR-22). */
  online: boolean;
  /** Minimum detector score for a face to count. Tuned in Stage R; default 0.5. */
  faceScoreThreshold: number;
}

/** Figure 4 of the proposal. Content starts CONCEALED and never starts anywhere else. */
export type ViewerState = 'CONCEALED' | 'VISIBLE' | 'AWAITING_SOURCE_PERMIT' | 'REVOKED' | 'CLOSED';

export type ViewerEvent =
  | { kind: 'DECISION'; decision: AccessDecision }
  | { kind: 'PERMIT_REQUESTED' }
  | { kind: 'PERMIT_GRANTED'; removed: RestrictionType[] }
  | { kind: 'PERMIT_DENIED' }
  | { kind: 'REVOKED' }
  | { kind: 'CLOSE' };

/** One row of the access audit log (FR-17, NFR-12, NFR-25). Never contains sensor data. */
export interface AuditRecord {
  at: number;
  packageId: string;
  viewerId: string;
  state: ViewerState;
  allow: boolean;
  unmet: RestrictionType[];
  latencyMs: number;
}

import type { SituationalAssessment } from './assessment.ts';
import type { RestrictionSet } from './restrictions.ts';

export function evaluateAccess(
  set: RestrictionSet,
  assessment: SituationalAssessment,
  context: EvaluationContext,
): AccessDecision {
  const started = performance.now();
  const verdicts: Verdict[] = [];

  const faces = assessment.camera.faces.filter(
    (face) => face.score >= context.faceScoreThreshold,
  );

  for (const restriction of set.restrictions) {
    switch (restriction.type) {
      case 'NUM_VIEWERS': {
        if (assessment.camera.status !== 'ok') {
          verdicts.push({
            type: restriction.type,
            status: 'UNKNOWN',
            reason:
              assessment.camera.status === 'denied'
                ? 'CAMERA_DENIED'
                : 'CAMERA_UNAVAILABLE',
          });
        } else if (faces.length === 0) {
          verdicts.push({
            type: restriction.type,
            status: 'UNSATISFIED',
            reason: 'NO_FACE',
          });
        } else if (faces.length > restriction.max) {
          verdicts.push({
            type: restriction.type,
            status: 'UNSATISFIED',
            reason: 'TOO_MANY_FACES',
          });
        } else {
          verdicts.push({
            type: restriction.type,
            status: 'SATISFIED',
            reason: 'OK',
          });
        }
        break;
      }

      case 'NO_EXT_DISPLAY': {
        const display = assessment.display;

        if (!display || display.status !== 'ok') {
          verdicts.push({
            type: restriction.type,
            status: 'UNKNOWN',
            reason: 'DISPLAY_UNKNOWN',
          });
        } else if (display.isExtended) {
          verdicts.push({
            type: restriction.type,
            status: 'UNSATISFIED',
            reason: 'EXTERNAL_DISPLAY',
          });
        } else {
          verdicts.push({
            type: restriction.type,
            status: 'SATISFIED',
            reason: 'OK',
          });
        }
        break;
      }

      case 'ALLOWED_LOCATION': {
        const location = assessment.location;

        if (!location || location.status !== 'ok') {
          verdicts.push({
            type: restriction.type,
            status: 'UNKNOWN',
            reason:
              location?.status === 'denied'
                ? 'LOCATION_DENIED'
                : 'LOCATION_UNAVAILABLE',
          });
          break;
        }

        if (location.lat === undefined || location.lon === undefined) {
          verdicts.push({
            type: restriction.type,
            status: 'UNKNOWN',
            reason: 'LOCATION_UNAVAILABLE',
          });
          break;
        }

        const distance = distanceMeters(
          location.lat,
          location.lon,
          restriction.lat,
          restriction.lon,
        );

        if (distance > restriction.radiusM) {
          verdicts.push({
            type: restriction.type,
            status: 'UNSATISFIED',
            reason: 'WRONG_LOCATION',
          });
        } else {
          verdicts.push({
            type: restriction.type,
            status: 'SATISFIED',
            reason: 'OK',
          });
        }
        break;
      }

      case 'ALLOW_PEOPLE':
      case 'DENY_PEOPLE': {
        // Account identity is meaningful only with one confidently observed viewer (FR-19, FR-21).
        if (assessment.camera.status !== 'ok') {
          verdicts.push({ type: restriction.type, status: 'UNKNOWN', reason:
            assessment.camera.status === 'denied' ? 'CAMERA_DENIED' : 'CAMERA_UNAVAILABLE' });
        } else if (faces.length === 0) {
          verdicts.push({ type: restriction.type, status: 'UNKNOWN', reason: 'NO_FACE' });
        } else if (faces.length > 1) {
          verdicts.push({ type: restriction.type, status: 'UNSATISFIED', reason: 'TOO_MANY_FACES' });
        } else if (!context.viewerId.trim()) {
          verdicts.push({ type: restriction.type, status: 'UNKNOWN', reason: 'NOT_ALLOWED_PERSON' });
        } else {
          const listed = restriction.people.includes(context.viewerId);
          const satisfied = restriction.type === 'ALLOW_PEOPLE' ? listed : !listed;
          verdicts.push({
            type: restriction.type,
            status: satisfied ? 'SATISFIED' : 'UNSATISFIED',
            reason: satisfied ? 'OK' : restriction.type === 'ALLOW_PEOPLE' ? 'NOT_ALLOWED_PERSON' : 'DENIED_PERSON',
          });
        }
        break;
      }
      case 'NO_EXT_RECORDING': {
        verdicts.push({
          type: restriction.type,
          status: 'ADVISORY',
          reason: 'ADVISORY_ONLY',
        });
        break;
      }

      default: {
        verdicts.push({
          type: restriction.type,
          status: 'UNKNOWN',
          reason: 'NOT_IMPLEMENTED',
        });
        break;
      }
    } // End of switch
  } // End of for loop

  const unmet = verdicts
    .filter((v) => v.status === 'UNSATISFIED' || v.status === 'UNKNOWN')
    .map((v) => v.type);

  return {
    at: Date.now(),
    allow: verdicts.every(
      (v) => v.status === 'SATISFIED' || v.status === 'ADVISORY',
    ),
    verdicts,
    unmet,
    latencyMs: performance.now() - started,
  };
}

function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const earthRadiusM = 6_371_000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return 2 * earthRadiusM * Math.asin(Math.sqrt(a));
}
