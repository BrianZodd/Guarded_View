import { useEffect, useRef, useState } from 'react';
import {
  describeUnmet, effectiveRestrictions, hasRestriction,
  type AccessDecision, type Assessor, type PackageView, type PermitResponse, type ViewerState,
} from '@guarded-view/core';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import { SecureRenderer } from '../ss3/SecureRenderer.tsx';
import { useViewerSession } from '../ss3/useViewerSession.ts';

/**
 * The protected viewer (WBS 14.1, BLUEPRINT.md Stage 6): fetch the package, explain the camera check
 * and ask for consent, then run SS3's viewer session and show the content only through
 * `SecureRenderer` (DECISIONS.md 2026-10-04). This screen never fetches the content key itself: the
 * session asks for it only after the first allowing decision (patent col. 4 ll. 19-22), and there is
 * no "ask" button, because the session notifies the sender and requests removal on its own
 * (claim 1 step 4). Refusal wording comes from core's describe.ts (NFR-19).
 */

/** What the viewer needs from the server client. */
export type ViewerClient = Pick<ApiClient, 'getPackage' | 'requestKey' | 'sendEvent' | 'reportViewers' | 'connect'>;

interface ViewerProps {
  api: ViewerClient;
  packageId: string;
  /** The signed-in account: identity restrictions are checked against it (FR-19). */
  self: string;
  /** Turns this account's wrapped key into a non-extractable content key (SS1's unwrapContentKey). */
  unwrap(wrapped: string): Promise<CryptoKey>;
  /** Starts the camera checks on `video` (SS2's createBrowserAssessor in the app). */
  startAssessor(video: HTMLVideoElement): Promise<Assessor>;
  onClose(): void;
}

/** Why a package cannot be opened at all, in the recipient's words (NFR-19). */
export function refusalFor(err: unknown): string {
  if (err instanceof ApiError && (err.status === 403 || err.status === 404)) return 'This was not sent to you.';
  return 'This could not be opened. Check the connection and try again.';
}

/** Consent answers given before the camera starts. `recordSa` is asked only under RECORD_SA. */
interface Consent {
  recordSa: boolean | undefined;
}

export function Viewer({ api, packageId, self, unwrap, startAssessor, onClose }: ViewerProps) {
  const [pkg, setPkg] = useState<PackageView | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [consent, setConsent] = useState<Consent | null>(null);

  // Fetch the package (ciphertext and restrictions only); a 403/404 or a withdrawn package is refused.
  useEffect(() => {
    let live = true;
    api.getPackage(packageId).then(
      (view) => {
        if (!live) return;
        if (view.revoked) setRefusal('The sender withdrew this.');
        else setPkg(view);
      },
      (err: unknown) => { if (live) setRefusal(refusalFor(err)); },
    );
    return () => { live = false; };
  }, [api, packageId]);

  return (
    <main>
      <div className="viewer-head">
        <h1>{pkg?.title ?? 'Protected item'}</h1>
        {/* Once the session runs, its own Close conceals first; before that there is nothing to conceal. */}
        {!(pkg && consent) && <button type="button" className="secondary" onClick={onClose}>Close</button>}
      </div>
      {refusal && <section className="card"><p className="bad" role="alert">{refusal}</p></section>}
      {!refusal && !pkg && <section className="card"><p>Loading…</p></section>}
      {pkg && !consent && <ConsentGate pkg={pkg} onAccept={setConsent} onDecline={onClose} />}
      {pkg && consent && (
        <Session pkg={pkg} self={self} consent={consent} api={api} unwrap={unwrap} startAssessor={startAssessor} onClose={onClose} />
      )}
    </main>
  );
}

/** The explanation shown before the camera starts (FR-06, NFR-05). Nothing runs until Accept. */
function ConsentGate({ pkg, onAccept, onDecline }: { pkg: PackageView; onAccept(c: Consent): void; onDecline(): void }) {
  const recordSa = hasRestriction(pkg.restrictions, 'RECORD_SA') !== undefined;
  const [keepPicture, setKeepPicture] = useState<boolean | null>(null);
  return (
    <section className="card" aria-label="Before you open this">
      <p>
        To show this, your camera checks your surroundings for as long as it is open. The check runs on
        this device: the camera picture is not recorded and never leaves it.
      </p>
      {hasRestriction(pkg.restrictions, 'NO_EXT_RECORDING') && <p>It also checks that no other phone is in view.</p>}
      {hasRestriction(pkg.restrictions, 'ALLOWED_LOCATION') && <p>It also checks where you are, so your browser will ask for your location.</p>}
      {recordSa && (
        <fieldset className="checklist">
          <legend>The sender may want to see your surroundings if you ask them to unlock this. Allow that?</legend>
          <label><input type="radio" name="record-sa" checked={keepPicture === true} onChange={() => setKeepPicture(true)} /> Yes</label>
          <label><input type="radio" name="record-sa" checked={keepPicture === false} onChange={() => setKeepPicture(false)} /> No</label>
        </fieldset>
      )}
      <div className="actions">
        <button type="button" className="secondary" onClick={onDecline}>Not now</button>
        {/* Under RECORD_SA the question must be answered either way before the camera starts. */}
        <button type="button" disabled={recordSa && keepPicture === null} onClick={() => onAccept({ recordSa: recordSa ? keepPicture === true : undefined })}>
          Start camera
        </button>
      </div>
    </section>
  );
}

interface SessionProps {
  pkg: PackageView;
  self: string;
  consent: Consent;
  api: ViewerClient;
  unwrap(wrapped: string): Promise<CryptoKey>;
  startAssessor(video: HTMLVideoElement): Promise<Assessor>;
  onClose(): void;
}

/** The running check: camera, SS3's session, the indicator and the renderer. */
function Session({ pkg, self, consent, api, unwrap, startAssessor, onClose }: SessionProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [assessor, setAssessor] = useState<Assessor | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  // Start from the sender's stored answer, if any (WBS 12.4): one pushed while this device was offline still applies.
  const [permit, setPermit] = useState<PermitResponse | null>(pkg.permit ?? null);
  const [decision, setDecision] = useState<AccessDecision | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);

  const session = useViewerSession(pkg, assessor, self, consent.recordSa, permit, api, unwrap, (d: AccessDecision, _s: ViewerState) => setDecision(d));
  // The newest `send`, for the push listener below, which is set up once.
  const sendRef = useRef(session.send);
  sendRef.current = session.send;

  // Start the camera checks once the video element exists.
  useEffect(() => {
    if (!videoRef.current) return;
    let live = true;
    startAssessor(videoRef.current).then(
      (a) => {
        if (live) setAssessor(a);
        else void a.stop();
      },
      () => { if (live) setCameraError('Camera permission is needed to check your surroundings.'); },
    );
    return () => { live = false; };
  }, [startAssessor]);

  // The sender's answers and withdrawals arrive over the push channel (patent 734-750, FR-24).
  useEffect(() => api.connect((message) => {
    if (message.channel !== 'recipient' || message.packageId !== pkg.id) return;
    if ('revoked' in message) {
      sendRef.current({ kind: 'REVOKED' });
      return;
    }
    const answer = message.permit;
    if (answer.decision === 'DENY') {
      sendRef.current({ kind: 'PERMIT_DENIED' });
      return;
    }
    // REMOVE or REPLACE: the session evaluates the effective set from its next tick.
    setPermit(answer);
    sendRef.current({ kind: 'PERMIT_GRANTED', removed: answer.decision === 'REMOVE' ? answer.remove : [] });
  }), [api, pkg.id]);

  // Track connectivity so the screen can say when the sender cannot be asked.
  useEffect(() => {
    const update = (): void => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  /** Close: the session conceals and drops the key first (ordering contract 1), then the screen goes. */
  function close(): void {
    session.send({ kind: 'CLOSE' });
    onClose();
  }

  const lines = overlayLines(pkg, permit, session.state, decision, online, cameraError);
  const showable = pkg.contentType.startsWith('image/');

  return (
    <section className="card">
      {/* FR-03: shown in every state but CLOSED while the camera is in use. */}
      {session.state !== 'CLOSED' && assessor && (
        <p className="indicator" role="status"><span className="dot" aria-hidden="true" /> Checking your surroundings</p>
      )}
      <SecureRenderer
        state={session.state}
        objectUrl={session.objectUrl}
        contentType={pkg.contentType}
        send={session.send}
        alt={pkg.title}
        overlay={<ul className="refusal">{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
      />
      {/* nova: SecureRenderer shows photos only; a text package stays concealed — upgrade with SS3's text path (ROADMAP open item). */}
      {!showable && <p className="note">Messages cannot be shown in this build yet; photos can.</p>}
      <p className="note camera-label">Your camera (the picture stays on this device)</p>
      <video ref={videoRef} playsInline muted className="gv-camera" />
      <div className="actions">
        <button type="button" className="secondary" onClick={close}>Close</button>
      </div>
    </section>
  );
}

/** What the concealing overlay says for the current state, in the recipient's words (NFR-19). */
export function overlayLines(
  pkg: PackageView, permit: PermitResponse | null, state: ViewerState, decision: AccessDecision | null,
  online: boolean, cameraError: string | null,
): string[] {
  if (state === 'REVOKED') return ['The sender withdrew this.'];
  if (state === 'CLOSED') return ['Closed.'];
  if (cameraError) return [cameraError];
  if (!decision) return ['Checking your surroundings…'];
  const awaiting = state === 'AWAITING_SOURCE_PERMIT';
  if (decision.allow && state === 'VISIBLE') return ['Opening…'];
  // Allowed yet concealed: fetching the key or decrypting failed, and doubt conceals (FR-21). The
  // session tries again on its next check.
  if (decision.allow && !awaiting) return ['This could not be opened safely, so it stays hidden. Trying again…'];
  // One line per unmet restriction, worded by core's describeUnmet against the set in force.
  const set = effectiveRestrictions(pkg.restrictions, permit);
  const lines = decision.verdicts
    .filter((v) => v.status !== 'SATISFIED')
    .map((v) => {
      const r = hasRestriction(set, v.type);
      return r ? describeUnmet(r, v.reason) : 'This cannot be shown right now.';
    });
  // Then what happens next: the sender was asked (patent 728), or cannot be asked while offline.
  if (awaiting) lines.push('We asked the sender to unlock this.');
  else if (!online) lines.push('A connection is needed to ask the sender.');
  return lines.length > 0 ? [...new Set(lines)] : ['This cannot be shown right now.'];
}
