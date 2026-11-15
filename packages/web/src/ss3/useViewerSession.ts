import { useEffect, useReducer, useRef, useState } from 'react';
import {
  evaluate, effectiveRestrictions, hasRestriction, isNewRefusal, reduceViewer, startTally,
  tallyViewers,
  type AccessDecision, type Assessor, type KeyRefusal, type PackageView, type PermitResponse,
  type RestrictionType, type SourceEvent, type ViewerEvent, type ViewerState,
} from '@guarded-view/core';
import { recordDecision } from './audit.ts';
import { armGate, conceal, disarmGate, release } from './keyGate.ts';

/**
 * WBS 1.3.3-1.3.5. The tick loop: assess, evaluate, reduce, and drive the key gate. The numbered
 * marks below are the ORDERING CONTRACT at the top of `core/src/viewerMachine.ts`; the reducer is
 * pure and cannot enforce them, so this file is where they are kept and where they are proved
 * (`useViewerSession.test.ts`). `keyGate.ts` here is SS3's port onto SS1's real gate.
 * Mount a fresh hook for each package; only one viewer session owns the device gate at a time.
 */

export const TICK_MS = 2000;
export const DEFAULT_FACE_THRESHOLD = 0.5;
export const DEFAULT_OBJECT_THRESHOLD = 0.5;

export interface ViewerApi {
  requestKey(id: string): Promise<string | KeyRefusal>;
  sendEvent(id: string, event: SourceEvent): Promise<void>;
  /** Resolves to the server's stored total for this recipient when it says (a second device may have raised it). */
  reportViewers(id: string, total: number): Promise<number | void>;
}

export interface ViewerSession {
  state: ViewerState;
  decision: AccessDecision | null;
  objectUrl: string | null;
  /** Every external event (permit, revoke, close) goes through here so leaving VISIBLE conceals first. */
  send(event: ViewerEvent): void;
}

export function useViewerSession(
  pkg: PackageView, assessor: Assessor | null, viewerId: string, recordSaConsent: boolean | undefined,
  permit: PermitResponse | null, api: ViewerApi, unwrap: (wrapped: string) => Promise<CryptoKey>,
  onDecision: (d: AccessDecision, state: ViewerState) => void,
): ViewerSession {
  const [state, dispatch] = useReducer(reduceViewer, 'CONCEALED');
  const [decision, setDecision] = useState<AccessDecision | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  // The ref is the source of truth for ordering; React state only mirrors it for rendering.
  const stateRef = useRef<ViewerState>('CONCEALED');
  const epoch = useRef(0);
  const keyArmed = useRef(false);
  const tally = useRef(startTally(pkg.viewerTotal));
  const reportedTotal = useRef(pkg.viewerTotal);
  const confirmedTotal = useRef(pkg.viewerTotal);
  const shown = useRef(false);
  const noted = useRef(0);
  const lastSent = useRef<readonly RestrictionType[] | null>(null);

  // The audit report is made after the state change it describes and can never throw into the caller.
  const note = (state: ViewerState, d: AccessDecision | null): void => {
    noted.current += 1;
    try {
      recordDecision({
        at: Date.now(), packageId: pkg.id, viewerId, state,
        allow: d?.allow ?? false, unmet: d?.unmet ?? [], latencyMs: d?.latencyMs ?? 0,
      }, (id, event) => api.sendEvent(id, event));
    } catch { /* reporting never changes what is on screen */ }
  };

  const transition = (event: ViewerEvent): ViewerState => {
    const prev = stateRef.current;
    const next = reduceViewer(prev, event);
    if (prev === 'VISIBLE' && next !== 'VISIBLE') {                                                        // contract 1
      conceal(); epoch.current += 1; setObjectUrl(null);
      if (shown.current) { shown.current = false; note(next, event.kind === 'DECISION' ? event.decision : null); }
    }
    if (next === 'VISIBLE' && prev !== 'VISIBLE') lastSent.current = null;                                // contract 5
    if (event.kind === 'PERMIT_GRANTED') lastSent.current = null;                                          // contract 5
    if (next === 'CLOSED' || next === 'REVOKED') { disarmGate(); keyArmed.current = false; }
    stateRef.current = next;
    dispatch(event);
    return next;
  };

  const failClosed = (): void => {                                                                         // contract 4
    if (stateRef.current !== 'VISIBLE') return;
    transition({ kind: 'DECISION', decision: { at: Date.now(), allow: false, verdicts: [], unmet: [], latencyMs: 0 } });
  };

  useEffect(() => {
    if (!assessor) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const set = effectiveRestrictions(pkg.restrictions, permit);
    const req = {
      needLocation: hasRestriction(set, 'ALLOWED_LOCATION') !== undefined,
      needDisplay: hasRestriction(set, 'NO_EXT_DISPLAY') !== undefined,
      needObjects: hasRestriction(set, 'NO_EXT_RECORDING') !== undefined,
      // The frame stays inside the assessment on this device; nothing transmits it.
      keepFrame: hasRestriction(set, 'RECORD_SA') !== undefined && recordSaConsent === true,
    };
    const live = () => !cancelled && stateRef.current !== 'REVOKED' && stateRef.current !== 'CLOSED';

    // Ticks run one after another (setTimeout after each finishes), so an async release never overlaps
    // the next evaluation; external events still arrive through `transition` at any time.
    const tick = async (): Promise<void> => {
      try {
        const startedAt = performance.now();
        const sa = await assessor.assess(req);
        if (!live()) return;
        if (document.visibilityState === 'hidden') { failClosed(); return; } // a hidden page is not displayable
        const d = evaluate(set, sa, {
          viewerId, viewerTally: tally.current, online: navigator.onLine,
          faceScoreThreshold: DEFAULT_FACE_THRESHOLD, objectScoreThreshold: DEFAULT_OBJECT_THRESHOLD,
          ...(recordSaConsent !== undefined ? { recordSaConsent } : {}),
        }, startedAt, performance.now());
        tally.current = tallyViewers(tally.current, sa, DEFAULT_FACE_THRESHOLD);
        if (tally.current.total > reportedTotal.current) {
          const sent = tally.current.total;
          reportedTotal.current = sent;
          // A failure rolls back only if no newer report superseded it; the local tally is never lowered.
          void api.reportViewers(pkg.id, sent).then(
            (stored) => {
              confirmedTotal.current = Math.max(confirmedTotal.current, sent);
              // Only ever raises the running total, so MAX_VIEWERS can only get stricter.
              if (typeof stored === 'number' && Number.isSafeInteger(stored) && stored > tally.current.total) {
                tally.current = { ...tally.current, total: stored };
                reportedTotal.current = Math.max(reportedTotal.current, stored);
                confirmedTotal.current = Math.max(confirmedTotal.current, stored);
              }
            },
            () => { if (reportedTotal.current === sent) reportedTotal.current = confirmedTotal.current; },
          );
        }
        setDecision(d);
        const wasVisible = stateRef.current === 'VISIBLE';
        const notedBefore = noted.current;
        const next = transition({ kind: 'DECISION', decision: d });
        onDecision(d, next);

        if (next === 'VISIBLE' && !wasVisible) {
          const mine = epoch.current;
          if (!keyArmed.current) {                                                                         // contract 2
            const wrapped = await api.requestKey(pkg.id);
            if (typeof wrapped !== 'string') { transition({ kind: 'REVOKED' }); return; }
            if (!live() || epoch.current !== mine || stateRef.current !== 'VISIBLE') return;
            const key = await unwrap(wrapped);
            if (!live() || epoch.current !== mine || stateRef.current !== 'VISIBLE') return;
            armGate(key);
            keyArmed.current = true;
          }
          const url = await release(pkg, d);
          if (!live() || epoch.current !== mine || stateRef.current !== 'VISIBLE') { conceal(); return; } // contract 3
          setObjectUrl(url);
          shown.current = true;
        }
        // Steady-state record (and the retry of a report that failed); transitions already noted themselves.
        if (noted.current === notedBefore) note(next === 'VISIBLE' && !shown.current ? 'CONCEALED' : next, d);

        if (isNewRefusal(next, d, lastSent.current) && navigator.onLine) {                                // contract 5
          const at = Date.now();
          await api.sendEvent(pkg.id, { kind: 'REFUSED', at, viewerId, unmet: d.unmet });
          await api.sendEvent(pkg.id, {
            kind: 'PERMIT_REQUEST', at, viewerId, unmet: d.unmet,
          });
          lastSent.current = d.unmet;
          if (live() && stateRef.current === 'CONCEALED') transition({ kind: 'PERMIT_REQUESTED' });
        }
      } catch {
        failClosed();
      } finally {
        if (live()) timer = setTimeout(() => void tick(), TICK_MS);
      }
    };
    const onVisibility = (): void => { if (document.visibilityState === 'hidden') failClosed(); };
    document.addEventListener('visibilitychange', onVisibility);
    void tick();
    return () => {
      cancelled = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); failClosed();
    };
  }, [assessor, pkg, viewerId, recordSaConsent, permit]);

  useEffect(() => () => { disarmGate(); keyArmed.current = false; void assessor?.stop(); }, [assessor, pkg]);

  return { state, decision, objectUrl, send: (event) => { transition(event); } };
}
