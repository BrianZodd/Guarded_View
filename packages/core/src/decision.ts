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
