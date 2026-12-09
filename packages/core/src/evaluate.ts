import { RESTRICTION_TYPES, type Restriction, type RestrictionSet, type RestrictionType } from './restrictions.ts';
import type { SituationalAssessment } from './assessment.ts';
import type { AccessDecision, EvaluationContext, Verdict, VerdictReason, ViewerTally } from './decision.ts';
import type { SaSummary } from './protocol.ts';

const ok = (type: RestrictionType): Verdict => ({ type, status: 'SATISFIED', reason: 'OK' });
const unsat = (type: RestrictionType, reason: VerdictReason): Verdict => ({ type, status: 'UNSATISFIED', reason });
const unknown = (type: RestrictionType, reason: VerdictReason): Verdict => ({ type, status: 'UNKNOWN', reason });

/**
 * Detector labels counted as external recording devices (patent (7), claim 9). COCO models often label a
 * phone held toward the camera, back first, as "remote"; counting it errs toward concealing (NFR-21).
 */
export const RECORDING_DEVICE_LABELS: readonly string[] = ['cell phone', 'remote'];

export function countFaces(sa: SituationalAssessment, threshold: number): number {
  return sa.camera.faces.filter((f) => f.score >= threshold).length;
}

/** Resumes a persisted running viewer total; the account holder already counted is taken as present. */
export function startTally(persistedTotal: number): ViewerTally {
  if (!Number.isInteger(persistedTotal) || persistedTotal < 0) {
    throw new RangeError(`viewer total must be a non-negative integer, got ${persistedTotal}`);
  }
  return { total: persistedTotal, lastCount: Math.min(persistedTotal, 1) };
}

/**
 * Patent (2): people who view at the same or different times add up. Without face recognition a new
 * viewer is a rise in the confident face count. A zero-face or unusable tick changes nothing, so a
 * glance away is not a second person; a full swap through an empty frame is not counted.
 */
export function tallyViewers(prev: ViewerTally, sa: SituationalAssessment, threshold: number): ViewerTally {
  if (sa.camera.status !== 'ok') return prev;
  const n = countFaces(sa, threshold);
  if (n === 0) return prev;
  return { total: prev.total + Math.max(0, n - prev.lastCount), lastCount: n };
}

/** UNKNOWN verdict when the camera cannot answer, else null. Every camera-based rule starts here. */
function cameraGate(sa: SituationalAssessment, type: RestrictionType): Verdict | null {
  switch (sa.camera.status) {
    case 'ok': return null;
    case 'denied': return unknown(type, 'CAMERA_DENIED');
    case 'absent':
    case 'obstructed':
    case 'stale': return unknown(type, 'CAMERA_UNAVAILABLE');
  }
}

export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Patent claims 4–11, one restriction at a time. Pure.
 * Facts known without a sensor (identity, the session's face maximum) are checked before the camera
 * gate so the reason shown to the recipient (FR-01) and the sender is the real one.
 */
export function evaluateRestriction(r: Restriction, sa: SituationalAssessment, ctx: EvaluationContext): Verdict {
  const t = r.type;
  switch (r.type) {
    case 'NUM_VIEWERS': {
      const gate = cameraGate(sa, t); if (gate) return gate;
      const n = countFaces(sa, ctx.faceScoreThreshold);
      if (n === 0) return unknown(t, 'NO_FACE');
      return n <= r.max ? ok(t) : unsat(t, 'TOO_MANY_FACES');
    }
    case 'MAX_VIEWERS': {
      if (ctx.viewerTally.total > r.max) return unsat(t, 'VIEWER_LIMIT_REACHED');
      const gate = cameraGate(sa, t); if (gate) return gate;
      if (countFaces(sa, ctx.faceScoreThreshold) === 0) return unknown(t, 'NO_FACE');
      const total = tallyViewers(ctx.viewerTally, sa, ctx.faceScoreThreshold).total;
      return total <= r.max ? ok(t) : unsat(t, 'VIEWER_LIMIT_REACHED');
    }
    case 'ALLOW_PEOPLE': {
      if (!ctx.viewerId.trim()) return unknown(t, 'NOT_ALLOWED_PERSON');
      if (!r.people.includes(ctx.viewerId)) return unsat(t, 'NOT_ALLOWED_PERSON');
      const gate = cameraGate(sa, t); if (gate) return gate;
      const n = countFaces(sa, ctx.faceScoreThreshold);
      if (n === 0) return unknown(t, 'NO_FACE');
      return n === 1 ? ok(t) : unsat(t, 'TOO_MANY_FACES');
    }
    case 'DENY_PEOPLE': {
      if (!ctx.viewerId.trim()) return unknown(t, 'NOT_ALLOWED_PERSON');
      if (r.people.includes(ctx.viewerId)) return unsat(t, 'DENIED_PERSON');
      const gate = cameraGate(sa, t); if (gate) return gate;
      const n = countFaces(sa, ctx.faceScoreThreshold);
      if (n === 0) return unknown(t, 'NO_FACE');
      return n === 1 ? ok(t) : unsat(t, 'TOO_MANY_FACES');
    }
    case 'VIEW_TOGETHER':
      return unsat(t, 'NOT_IMPLEMENTED');
    case 'ALLOWED_LOCATION': {
      const loc = sa.location;
      if (!loc || loc.status === 'unavailable' || loc.status === 'unsupported') return unknown(t, 'LOCATION_UNAVAILABLE');
      if (loc.status === 'denied') return unknown(t, 'LOCATION_DENIED');
      const { lat, lon, accuracyM } = loc;
      // A fix without a usable accuracy radius is not a fix: never read it as perfectly precise (NFR-21).
      if (lat === undefined || lon === undefined || accuracyM === undefined) return unknown(t, 'LOCATION_UNAVAILABLE');
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(accuracyM) || accuracyM < 0) {
        return unknown(t, 'LOCATION_UNAVAILABLE');
      }
      const d = haversineM(lat, lon, r.lat, r.lon);
      if (d + accuracyM <= r.radiusM) return ok(t);
      if (d - accuracyM > r.radiusM) return unsat(t, 'WRONG_LOCATION');
      return unknown(t, 'WRONG_LOCATION');
    }
    case 'NO_EXT_RECORDING': {
      const gate = cameraGate(sa, t); if (gate) return gate;
      const o = sa.objects;
      if (!o || o.status !== 'ok') return unknown(t, 'RECORDING_CHECK_UNAVAILABLE');
      const seen = o.detections.some((d) => d.score >= ctx.objectScoreThreshold && RECORDING_DEVICE_LABELS.includes(d.label));
      return seen ? unsat(t, 'RECORDING_DEVICE') : ok(t);
    }
    case 'NO_EXT_DISPLAY': {
      const d = sa.display;
      if (d?.isExtended === true || (d?.screens?.length ?? 0) > 1) return unsat(t, 'EXTERNAL_DISPLAY');
      // Claim 10 needs the external path known to be off. A lone screen that is not the built-in panel
      // may be a desktop monitor or a closed laptop on a projector, and mirroring is invisible to the web.
      const only = d?.screens?.length === 1 ? d.screens[0] : undefined;
      return d?.status === 'ok' && d.isExtended === false && only?.isInternal === true ? ok(t) : unknown(t, 'DISPLAY_UNKNOWN');
    }
    case 'RECORD_SA': {
      if (ctx.recordSaConsent !== true) return unsat(t, 'CONSENT_REFUSED');
      const gate = cameraGate(sa, t); if (gate) return gate;
      // Satisfied only while the situation is actually being recorded, not merely consented to.
      return sa.frameJpeg && sa.frameJpeg.length > 0 ? ok(t) : unknown(t, 'CAMERA_UNAVAILABLE');
    }
  }
}

const ORDER = new Map<RestrictionType, number>(RESTRICTION_TYPES.map((t, i) => [t, i]));

/**
 * FR-20, claim 1 step 5(i): allow only when every verdict is SATISFIED. `startedAt` is when the tick began
 * (before assessment) so latencyMs covers capture + inference + evaluation (NFR-01).
 * NFR-22: all nine checks run locally, so `ctx.online` never changes a verdict here; it gates the
 * permit channel in the UI instead.
 */
export function evaluate(
  set: RestrictionSet, sa: SituationalAssessment, ctx: EvaluationContext, startedAt: number, now: number,
): AccessDecision {
  const verdicts = set.restrictions.map((r) => evaluateRestriction(r, sa, ctx));
  const unmet = verdicts
    .filter((v) => v.status !== 'SATISFIED')
    .map((v) => v.type)
    .sort((a, b) => (ORDER.get(a) ?? 99) - (ORDER.get(b) ?? 99));
  return { at: now, allow: unmet.length === 0, verdicts, unmet, latencyMs: now - startedAt };
}

/** The structured SA that travels with a permit request. Never includes faces' boxes or frames. */
export function summarize(sa: SituationalAssessment, threshold: number): SaSummary {
  const scores = sa.camera.faces.map((f) => f.score);
  const out: SaSummary = {
    at: sa.at,
    faceCount: countFaces(sa, threshold),
    topScore: scores.length ? Math.max(...scores) : null,
  };
  if (sa.location) {
    const { status, lat, lon, accuracyM } = sa.location;
    out.location = { status, ...(lat !== undefined ? { lat } : {}), ...(lon !== undefined ? { lon } : {}), ...(accuracyM !== undefined ? { accuracyM } : {}) };
  }
  if (sa.display?.isExtended !== undefined) out.displayExtended = sa.display.isExtended;
  return out;
}
