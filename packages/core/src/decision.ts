import type { SituationalAssessment } from './assessment.ts';
import type { RestrictionSet } from './restrictions.ts';
import { evaluate } from './evaluate.ts';
import type { RestrictionType } from './restrictions.ts';

/**
 * SS3 vocabulary. A Verdict is the engine's answer for one restriction; an AccessDecision is the
 * answer for the whole set. The viewer state machine consumes AccessDecisions and nothing else.
 */

export type VerdictStatus =
  | 'SATISFIED' // patent claims 4-11: the condition holds
  | 'UNSATISFIED' // the condition is known not to hold
  | 'UNKNOWN'; // cannot be determined: resolves to conceal (FR-21, NFR-21)

export type VerdictReason =
  | 'OK'
  | 'CAMERA_DENIED'
  | 'CAMERA_UNAVAILABLE'
  | 'NO_FACE'
  | 'TOO_MANY_FACES'
  | 'VIEWER_LIMIT_REACHED'
  | 'NOT_ALLOWED_PERSON'
  | 'DENIED_PERSON'
  | 'LOCATION_DENIED'
  | 'LOCATION_UNAVAILABLE'
  | 'WRONG_LOCATION'
  | 'RECORDING_DEVICE'
  | 'RECORDING_CHECK_UNAVAILABLE'
  | 'EXTERNAL_DISPLAY'
  | 'DISPLAY_UNKNOWN'
  | 'CONSENT_REFUSED'
  | 'NOT_IMPLEMENTED'
  | 'OFFLINE';

export interface Verdict {
  type: RestrictionType;
  status: VerdictStatus;
  reason: VerdictReason;
}

export interface AccessDecision {
  at: number;
  /** True only when every verdict is SATISFIED (FR-20, patent claim 1 step 5(i)). */
  allow: boolean;
  verdicts: Verdict[];
  /** Types whose verdict is UNSATISFIED or UNKNOWN, in RESTRICTION_TYPES order. Feeds FR-01. */
  unmet: RestrictionType[];
  /** Milliseconds from assessment start to this decision (NFR-01). */
  latencyMs: number;
}

/**
 * Patent (2), col. 6 ll. 7-17: the running total of people who have viewed this package on this
 * account, at the same or different times. `lastCount` is the last confident face count, so a rise
 * is a new viewer. Built by `startTally` and advanced by `tallyViewers` in evaluate.ts.
 */
export interface ViewerTally {
  total: number;
  lastCount: number;
}

/** Facts the engine needs that are not sensor data. Supplied by SS1 (identity) and SS3 (session). */
export interface EvaluationContext {
  /** Authenticated account id of the person holding the device (FR-14). */
  viewerId: string;
  /** The running viewer total before this tick. Feeds MAX_VIEWERS. */
  viewerTally: ViewerTally;
  /** Whether the recipient agreed to RECORD_SA at open time. undefined when not asked. */
  recordSaConsent?: boolean;
  /** navigator.onLine or equivalent (NFR-22). */
  online: boolean;
  /** Minimum detector score for a face to count. Tuned in Stage R; default 0.5. */
  faceScoreThreshold: number;
  /** Minimum detector score for a recording device to count (claim 9). Tuned in Stage R; default 0.5. */
  objectScoreThreshold: number;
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
/** Compatibility entry point for 14.2 and the local M9 gate; all rules live in evaluate.ts. */
export function evaluateAccess(
  set: RestrictionSet, assessment: SituationalAssessment, context: EvaluationContext,
): AccessDecision {
  const startedAt = Date.now();
  return evaluate(set, assessment, context, startedAt, Date.now());
}
