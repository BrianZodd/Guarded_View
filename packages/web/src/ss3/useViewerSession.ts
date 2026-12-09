import { useEffect, useReducer, useRef, useState } from 'react';
import {
  TICK_MS, evaluate, effectiveRestrictions, hasRestriction, isNewRefusal, reduceViewer, startTally,
  summarize, tallyViewers, toBase64Url,
  type AccessDecision, type Assessor, type KeyRefusal, type PackageView, type PermitResponse,
  type RestrictionType, type SituationalAssessment, type SourceEvent, type ViewerEvent, type ViewerState,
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

export { TICK_MS };
/** The NFR-02 ceiling: an assessment that has not produced a result this long after it began conceals (NFR-09). */
export const ASSESS_BOUND_MS = 3000;
export const DEFAULT_FACE_THRESHOLD = 0.5;
// nova: unmeasured on a phone — set from ?demo=measure runs once a held-up phone has been recorded
export const DEFAULT_OBJECT_THRESHOLD = 0.3;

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
  // The sender's answers seen so far, so a request still being sent can tell one arrived meanwhile.
  const answers = useRef({ granted: 0, denied: 0 });
  // Kept across effect runs: a new permit must not make an unfocused window look focused.
  const unfocused = useRef(false);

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
    if (event.kind === 'PERMIT_GRANTED') { lastSent.current = null; answers.current.granted += 1; }       // contract 5
    if (event.kind === 'PERMIT_DENIED') answers.current.denied += 1;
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
    let bound: ReturnType<typeof setTimeout> | undefined;
    const set = effectiveRestrictions(pkg.restrictions, permit);
    const req = {
      needLocation: hasRestriction(set, 'ALLOWED_LOCATION') !== undefined,
      needDisplay: hasRestriction(set, 'NO_EXT_DISPLAY') !== undefined,
      needObjects: hasRestriction(set, 'NO_EXT_RECORDING') !== undefined,
      // The frame is kept only under RECORD_SA with consent, and leaves in one permit request or not at all.
      keepFrame: hasRestriction(set, 'RECORD_SA') !== undefined && recordSaConsent === true,
    };
    // RECORD_SA in force that the recipient was never asked about: conceal until they answer (invariant 4).
    const consentPending = hasRestriction(set, 'RECORD_SA') !== undefined && recordSaConsent === undefined;
    const live = () => !cancelled && stateRef.current !== 'REVOKED' && stateRef.current !== 'CLOSED';

    // One assessment, or a failure when it does not answer in time; a late answer has no taker.   // contract 6
    const assessInTime = (): Promise<SituationalAssessment> => new Promise((resolve, reject) => {
      bound = setTimeout(() => reject(new Error('assessment did not finish')), ASSESS_BOUND_MS);
      assessor.assess(req).then(resolve, reject).finally(() => clearTimeout(bound));
    });

    // Ticks run one after another (setTimeout after each finishes), so an async release never overlaps
    // the next evaluation; external events still arrive through `transition` at any time.
    const tick = async (): Promise<void> => {
      try {
        const startedAt = performance.now();
        const sa = await assessInTime();
        if (!live()) return;
        // A hidden page or an unfocused window is not displayable, so nothing is released and nothing is reported displayed.
        if (document.visibilityState === 'hidden' || unfocused.current || consentPending) { failClosed(); return; }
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
          const before = { ...answers.current };
          await api.sendEvent(pkg.id, { kind: 'REFUSED', at, viewerId, unmet: d.unmet });
          // The summary always goes; the one frame goes only under RECORD_SA with consent, in this request alone.
          const request: Extract<SourceEvent, { kind: 'PERMIT_REQUEST' }> = {
            kind: 'PERMIT_REQUEST', at, viewerId, unmet: d.unmet, summary: summarize(sa, DEFAULT_FACE_THRESHOLD),
          };
          if (req.keepFrame && sa.frameJpeg && sa.frameJpeg.length > 0) request.frameJpeg = toBase64Url(sa.frameJpeg);
          await api.sendEvent(pkg.id, request);
          // An answer that arrived while this was sending settles it: a grant reset the marker, a denial ends the wait.
          if (answers.current.granted === before.granted) lastSent.current = d.unmet;
          const answered = answers.current.granted !== before.granted || answers.current.denied !== before.denied;
          if (live() && stateRef.current === 'CONCEALED' && !answered) transition({ kind: 'PERMIT_REQUESTED' });
        }
      } catch {
        failClosed();
      } finally {
        if (live()) timer = setTimeout(() => void tick(), TICK_MS);
      }
    };
    const onVisibility = (): void => { if (document.visibilityState === 'hidden') failClosed(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', failClosed);
    void tick();
    return () => {
      cancelled = true; clearTimeout(timer); clearTimeout(bound);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', failClosed);
      failClosed();
    };
  }, [assessor, pkg, viewerId, recordSaConsent, permit]);

  // Tracked from mount, not from when the camera is ready: the camera's own permission prompt takes focus
  // before the assessor exists, and on Android no focus event follows until the page is touched.
  useEffect(() => {
    const onBlur = (): void => { unfocused.current = true; };
    const onFocus = (): void => { unfocused.current = false; };
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  useEffect(() => () => { disarmGate(); keyArmed.current = false; void assessor?.stop(); }, [assessor, pkg]);

  return { state, decision, objectUrl, send: (event) => { transition(event); } };
}
