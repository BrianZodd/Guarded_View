import type { RestrictionSet, RestrictionType } from './restrictions.ts';
import type { LocationAssessment } from './assessment.ts';
import type { Jwk, PackageView } from './envelope.ts';

/**
 * Server API and WebSocket message shapes. The server stores and routes; it never decides
 * (proposal 3.2). Every route under /api except identity/auth needs `Authorization: Bearer <token>`.
 *
 *   POST /api/identity/register   DeviceIdentity                 -> 201 | 409 id taken
 *   GET  /api/auth/challenge/:id                                 -> { nonce }
 *   POST /api/auth/verify         AuthVerifyRequest              -> { token, expiresAt }
 *   GET  /api/users                                              -> { users: { id, wrappingKey }[] }
 *   POST /api/packages            ProtectedPackage               -> 201 { id }  (each recipient's open devices are pushed `arrived`)
 *   GET  /api/inbox                                              -> { packages: PackageSummary[] }  (no ciphertext; open one with GET /api/packages/:id)
 *   GET  /api/packages/:id                                       -> PackageView
 *   POST /api/packages/:id/key                                   -> { wrappedKey } | 403 KeyRefusal
 *   POST /api/packages/:id/revoke  (sender only)                 -> 204
 *   POST /api/packages/:id/events  SourceEvent                   -> 202  (pushed to sender over WS; a PERMIT_REQUEST carries the SaSummary, and one frame only under RECORD_SA)
 *   POST /api/packages/:id/viewers ViewerTotalReport (recipient)  -> 200 { total }  (stored as max(old, new); 409 once revoked)
 *   POST /api/packages/:id/permit  PermitResponse & { viewerId: string } (sender only)  -> 202  (pushed to recipient over WS)
 *   GET  /api/requests             (sender: permit requests still waiting for an answer)  -> { requests: OpenPermitRequest[] }
 *   GET  /api/audit                (sender: all rows on own packages; anyone: own actions)  -> { records: AuditEntry[] }
 *   WS   /ws?token=...             server -> client PushMessage
 */

export interface AuthVerifyRequest {
  id: string;
  nonce: string;
  /** ECDSA P-256 SHA-256 signature over utf8(nonce), base64url. */
  signature: string;
}

/**
 * One entry of GET /api/users: an account and the public RSA-OAEP key a sender wraps content keys
 * for (BLUEPRINT.md Stage 6 step 4). Signing keys stay on the server; only it checks logins.
 */
export interface AccountEntry {
  id: string;
  wrappingKey: Jwk;
}

/**
 * One inbox line: what a list shows about a package, never its ciphertext, nonce or any key. The full
 * `PackageView` comes from GET /api/packages/:id when the package is opened.
 */
export type PackageSummary = Pick<
  PackageView,
  'id' | 'senderId' | 'createdAt' | 'contentType' | 'title' | 'restrictions' | 'restrictionDigest' | 'revoked'
>;

/** A permit request the sender has not answered yet (patent 728 to 732); read from GET /api/requests. */
export interface OpenPermitRequest {
  packageId: string;
  viewerId: string;
  at: number;
  unmet: RestrictionType[];
}

export type KeyRefusalReason = 'NOT_RECIPIENT' | 'REVOKED' | 'UNKNOWN_PACKAGE';

export interface KeyRefusal {
  refused: true;
  reason: KeyRefusalReason;
}

/** The kinds of row the server writes to its audit log (FR-17, NFR-12); the viewer events are SourceEvent kinds. */
export type AuditKind =
  | SourceEvent['kind'] | 'KEY_RELEASED' | 'KEY_REFUSED' | 'PERMIT_RESPONSE' | 'REVOKED' | 'VIEWERS';

/** One row of GET /api/audit: who did what to which package, and when. Control information only, never content or keys. */
export interface AuditEntry {
  seq: number;
  at: number;
  packageId: string;
  actorId: string;
  kind: AuditKind;
  detail: Record<string, unknown>;
}

/**
 * The structured situational awareness summary that travels with a permit request (patent 728-730).
 * Chosen resolution of the NFR-23 conflict (Brian, 2026-09-06): the summary always goes; a frame goes
 * only under RECORD_SA with consent. It exists only in the live push to the sender; the server keeps
 * the control fields of the request and nothing of this.
 */
export interface SaSummary {
  at: number;
  faceCount: number;
  /** Highest face score in frame, 0..1, or null when no face. */
  topScore: number | null;
  location?: Pick<LocationAssessment, 'status' | 'lat' | 'lon' | 'accuracyM'>;
  displayExtended?: boolean;
}

/** Recipient -> server. The running viewer total (patent (2)); the server never lets it decrease. */
export interface ViewerTotalReport {
  total: number;
}

/**
 * Recipient -> server -> sender. REFUSED is patent 726 and PERMIT_REQUEST is 728; the viewer sends both
 * automatically, once per refusal. Only PERMIT_REQUEST carries the situation: the `SaSummary`, and
 * `frameJpeg` (one low-resolution JPEG, base64url, at most MAX_FRAME_BYTES) only when the effective
 * restriction set holds RECORD_SA and the recipient consented at open time (invariant 4). The other
 * kinds are control information only.
 */
export type SourceEvent =
  | { kind: 'REFUSED'; at: number; viewerId: string; unmet: RestrictionType[] }
  | { kind: 'PERMIT_REQUEST'; at: number; viewerId: string; unmet: RestrictionType[]; summary: SaSummary; frameJpeg?: string }
  | { kind: 'DISPLAYED'; at: number; viewerId: string }
  | { kind: 'CONCEALED'; at: number; viewerId: string; unmet: RestrictionType[] };

/** Sender -> server -> recipient. Patent figure 7B/7C decisions 734 and 736. */
export type PermitResponse =
  | { decision: 'REMOVE'; remove: RestrictionType[] } // 738: drop these restrictions for this recipient
  | { decision: 'DENY' } // 744: keep everything, stay concealed
  | { decision: 'REPLACE'; restrictions: RestrictionSet }; // 750: evaluate this set instead

export type PushMessage =
  | { channel: 'source'; packageId: string; event: SourceEvent }
  /** `permit` is the answer as the sender gave it; `seq` is the server's count of answers for this recipient and package. */
  | { channel: 'recipient'; packageId: string; permit: PermitResponse; seq: number }
  | { channel: 'recipient'; packageId: string; revoked: true }
  /** A package was stored for this account. Carries the id only: the recipient re-reads its inbox. */
  | { channel: 'recipient'; packageId: string; arrived: true };
