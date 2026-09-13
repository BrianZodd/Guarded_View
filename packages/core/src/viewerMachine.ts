import type { ViewerEvent, ViewerState } from './decision.ts';
import type { PermitResponse } from './protocol.ts';
import type { RestrictionSet } from './restrictions.ts';

/*
 * ORDERING CONTRACT for the component that drives this reducer and the SS1 key gate
 * (`packages/web/src/ss3/useViewerSession.ts`, Stage 5). The reducer is pure and cannot enforce
 * these; whoever wires it to `release` / `conceal` must.
 *
 * 1. Leaving VISIBLE, for any reason (a disallowing decision, REVOKED, CLOSE, unmount), conceals
 *    first: call `conceal()` to drop the key and plaintext and revoke the object URL, and only then
 *    let the new state become observable (dispatch, render, audit, notify the source).
 *    No frame may show content under a state that is not VISIBLE. (FR-23, FR-24, FR-16, NFR-09, NFR-11)
 * 2. Entering VISIBLE releases the key only after the decision that allowed it: evaluate the
 *    current effective set, reduce, and call `release` only when the reduced state is VISIBLE.
 *    Never release speculatively or ahead of the decision. (FR-20, patent claim 1 step 5)
 * 3. `release` is async. When it resolves, re-check that the session is still live and still
 *    VISIBLE under the same effective set; if anything moved meanwhile, conceal and discard the
 *    result instead of showing it. (FR-23, FR-24, NFR-11)
 * 4. Any thrown error in assessment, evaluation or release counts as a disallowing decision.
 *    Doubt conceals. (FR-21, NFR-21)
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
