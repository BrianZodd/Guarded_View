import type { AccessDecision, ViewerEvent, ViewerState } from './decision.ts';
import type { PermitResponse } from './protocol.ts';
import type { RestrictionSet, RestrictionType } from './restrictions.ts';

/*
 * ORDERING CONTRACT for the component that drives this reducer and the SS1 key gate
 * (`packages/web/src/ss3/useViewerSession.ts`, Stage 5). The reducer is pure and cannot enforce
 * these; whoever wires it to the broker, `release` and `conceal` must.
 *
 * 1. Leaving VISIBLE, for any reason (a disallowing decision, REVOKED, CLOSE, unmount), conceals
 *    first: call `conceal()` to drop the plaintext and revoke the object URL, and only then let the
 *    new state become observable (dispatch, render, audit, notify the source).
 *    No frame may show content under a state that is not VISIBLE. (FR-23, FR-24, FR-16, NFR-09, NFR-11)
 * 2. Entering VISIBLE uses the key only after the decision that allowed it: evaluate the current
 *    effective set, reduce, and only when the reduced state is VISIBLE fetch the wrapped key from the
 *    broker (first time only), arm the gate and `release`. The device holds no key before the first
 *    allowing decision (patent col. 4 ll. 19-22, Fig. 7A 716-718; FR-20, claim 1 step 5).
 * 3. Key fetch and `release` are async. When they resolve, re-check that the session is still live
 *    and still VISIBLE under the same effective set; if anything moved meanwhile, conceal and discard
 *    the result instead of showing it. (FR-23, FR-24, NFR-11)
 * 4. Any thrown error in assessment, evaluation, key fetch or release counts as a disallowing
 *    decision. Doubt conceals. (FR-21, NFR-21)
 * 5. When `isNewRefusal` is true, send REFUSED (726) and PERMIT_REQUEST with the SA summary (728)
 *    without waiting for the recipient, then dispatch PERMIT_REQUESTED only if the send succeeded and
 *    the sender has not answered meanwhile. One frame goes with the request only when the effective
 *    set holds RECORD_SA and the recipient consented; it lives in that one request and nowhere else.
 *    Clear the remembered unmet set on entering VISIBLE and on PERMIT_GRANTED; keep it after
 *    PERMIT_DENIED. (claim 1 step 4, FR-25, invariant 4)
 * 6. An assessment that does not finish within the bound conceals, and its late result is discarded
 *    rather than evaluated. (NFR-02, NFR-09)
 */

/**
 * Proposal Figure 4 + patent Figures 7B/7C. Pure reducer. Content starts CONCEALED, never elsewhere.
 *
 *  CONCEALED  + DECISION(allow)      → VISIBLE           (Fig 4 step 420)
 *  CONCEALED  + DECISION(!allow)     → CONCEALED
 *  CONCEALED  + PERMIT_REQUESTED     → AWAITING_SOURCE_PERMIT   (patent 728)
 *  VISIBLE    + DECISION(!allow)     → CONCEALED         (Fig 4 step 428, FR-23)
 *  VISIBLE    + DECISION(allow)      → VISIBLE
 *  AWAITING   + PERMIT_GRANTED       → CONCEALED         (738: the next tick evaluates the effective set)
 *  AWAITING   + PERMIT_DENIED        → CONCEALED         (744-746)
 *  AWAITING   + DECISION(allow)      → VISIBLE           (situation changed while waiting)
 *  AWAITING   + DECISION(!allow)     → AWAITING_SOURCE_PERMIT
 *  any        + REVOKED              → REVOKED           (FR-24)
 *  any        + CLOSE                → CLOSED
 *  REVOKED / CLOSED absorb every event.
 */
export function reduceViewer(state: ViewerState, event: ViewerEvent): ViewerState {
  if (state === 'REVOKED' || state === 'CLOSED') return state;
  if (event.kind === 'REVOKED') return 'REVOKED';
  if (event.kind === 'CLOSE') return 'CLOSED';
  switch (state) {
    case 'CONCEALED':
      if (event.kind === 'DECISION') return event.decision.allow ? 'VISIBLE' : 'CONCEALED';
      if (event.kind === 'PERMIT_REQUESTED') return 'AWAITING_SOURCE_PERMIT';
      return state;
    case 'VISIBLE':
      if (event.kind === 'DECISION') return event.decision.allow ? 'VISIBLE' : 'CONCEALED';
      return state;
    case 'AWAITING_SOURCE_PERMIT':
      if (event.kind === 'PERMIT_GRANTED' || event.kind === 'PERMIT_DENIED') return 'CONCEALED';
      if (event.kind === 'DECISION') return event.decision.allow ? 'VISIBLE' : state;
      return state;
  }
}

/**
 * Patent Fig. 7B: a refused decision (724) notifies the source (726) and asks it to remove the unmet
 * restrictions (728), once per refusal. `state` is the state after reducing `decision`; `lastSent` is
 * the unmet set last sent to the source, or null. `unmet` is in RESTRICTION_TYPES order on both sides.
 */
export function isNewRefusal(state: ViewerState, decision: AccessDecision, lastSent: readonly RestrictionType[] | null): boolean {
  if (decision.allow || state !== 'CONCEALED') return false;
  if (lastSent === null || lastSent.length !== decision.unmet.length) return true;
  return lastSent.some((type, i) => type !== decision.unmet[i]);
}

/**
 * The restriction set the engine evaluates after the sender answered. The AAD still binds the
 * ORIGINAL set (that is what was encrypted); the permit arrives over the authenticated channel.
 * REMOVE drops types, and removing all of them yields an empty set that allows (patent 736);
 * REPLACE swaps the set (patent 750); DENY leaves it as it was. See DECISIONS.md 2026-09-13.
 */
export function effectiveRestrictions(original: RestrictionSet, permit: PermitResponse | null): RestrictionSet {
  if (!permit || permit.decision === 'DENY') return original;
  if (permit.decision === 'REPLACE') return permit.restrictions;
  const drop = new Set(permit.remove);
  return { version: 1, restrictions: original.restrictions.filter((r) => !drop.has(r.type)) };
}

/**
 * The permit in force after the sender answers again, given the one in force before. The server stores
 * this and the device applies it when an answer arrives by push, so a re-read of the package equals what
 * the live path produced. A later answer builds on an earlier one instead of overwriting it:
 *  - REPLACE is the new set whatever came before;
 *  - REMOVE takes types out of a previous replacement, adds to a previous removal, otherwise stands alone;
 *  - DENY withdraws earlier removals (the original set applies again) but never loosens a replacement.
 */
export function composePermit(previous: PermitResponse | null, next: PermitResponse): PermitResponse {
  switch (next.decision) {
    case 'REPLACE':
      return next;
    case 'REMOVE': {
      if (previous?.decision === 'REPLACE') {
        const drop = new Set(next.remove);
        return { decision: 'REPLACE', restrictions: { version: 1, restrictions: previous.restrictions.restrictions.filter((r) => !drop.has(r.type)) } };
      }
      if (previous?.decision === 'REMOVE') return { decision: 'REMOVE', remove: [...new Set([...previous.remove, ...next.remove])] };
      return next;
    }
    case 'DENY':
      return previous?.decision === 'REPLACE' ? previous : next;
  }
}

/** The permit a device holds and how many of the sender's answers it includes (the server's count). */
export interface PermitInForce {
  permit: PermitResponse | null;
  seq: number;
}

export type AnswerOutcome =
  | { kind: 'applied'; inForce: PermitInForce }
  /** Not newer than what is held: ignored, so an older permit never lands over a newer one. */
  | { kind: 'stale' }
  /** One or more answers were missed: composing here would not equal the server, so read the package again. */
  | { kind: 'gap' };

/** Applies one pushed answer, numbered by the server, to the permit a device holds. */
export function applyAnswer(held: PermitInForce, answer: PermitResponse, seq: number): AnswerOutcome {
  if (seq <= held.seq) return { kind: 'stale' };
  if (seq > held.seq + 1) return { kind: 'gap' };
  return { kind: 'applied', inForce: { permit: composePermit(held.permit, answer), seq } };
}
