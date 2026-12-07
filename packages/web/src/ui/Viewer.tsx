import { useEffect, useRef, useState } from 'react';
import {
  applyAnswer, describeUnmet, effectiveRestrictions, hasRestriction,
  type AccessDecision, type Assessor, type PackageView, type PermitInForce, type PermitResponse, type ViewerState,
} from '@guarded-view/core';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import { requestScreenDetails } from '../ss2/display.ts';
import { SecureRenderer, isRenderable } from '../ss3/SecureRenderer.tsx';
import { useViewerSession } from '../ss3/useViewerSession.ts';
import { CameraIcon, LockIcon, PhoneIcon, PinIcon, ScreenIcon } from './icons.tsx';
import { LevelBadge } from './LevelBadge.tsx';
import { onReconnect } from './pushHub.ts';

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
  /** Under NO_EXT_DISPLAY: whether the browser gave this page the screen list. False leaves the check UNKNOWN. */
  screenList?: boolean;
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
        <div>
          <h1>{pkg?.title ?? 'Protected item'}</h1>
          {pkg && <p className="note">from {pkg.senderId} · <LevelBadge set={pkg.restrictions} /></p>}
        </div>
        {/* Once the session runs, its own Close conceals first; before that there is nothing to conceal. */}
        {!(pkg && consent) && <button type="button" className="secondary" onClick={onClose}>Close</button>}
      </div>
      {refusal && <section className="card"><p className="bad" role="alert">{refusal}</p></section>}
      {!refusal && !pkg && <section className="card"><p className="note" role="status">Loading…</p></section>}
      {/* nova: photos only — other kinds never reach the session, so no key is asked for and nothing is decrypted; upgrade with SS3's text path (ROADMAP open item). */}
      {pkg && !isRenderable(pkg.contentType) && (
        <section className="card">
          <SecureRenderer
            state="CONCEALED"
            objectUrl={null}
            contentType={pkg.contentType}
            overlay={<p>This kind of content cannot be shown in this app yet. Only photos can.</p>}
          />
        </section>
      )}
      {pkg && isRenderable(pkg.contentType) && !consent && <ConsentGate pkg={pkg} onAccept={setConsent} onDecline={onClose} />}
      {pkg && consent && isRenderable(pkg.contentType) && (
        <Session pkg={pkg} self={self} consent={consent} api={api} unwrap={unwrap} startAssessor={startAssessor} onClose={onClose} />
      )}
    </main>
  );
}

/** The explanation shown before the camera starts (FR-06, NFR-05). Nothing runs until Accept. */
function ConsentGate({ pkg, onAccept, onDecline }: { pkg: PackageView; onAccept(c: Consent): void; onDecline(): void }) {
  const recordSa = hasRestriction(pkg.restrictions, 'RECORD_SA') !== undefined;
  const [keepPicture, setKeepPicture] = useState<boolean | null>(null);
  const [asking, setAsking] = useState(false);
  const needsDisplay = hasRestriction(pkg.restrictions, 'NO_EXT_DISPLAY') !== undefined;

  /** The screen-list prompt needs this click, and the tick loop never prompts, so it is asked here. */
  async function accept(): Promise<void> {
    const consent: Consent = { recordSa: recordSa ? keepPicture === true : undefined };
    if (needsDisplay) {
      setAsking(true);
      consent.screenList = await requestScreenDetails();
    }
    onAccept(consent);
  }
  return (
    <section className="card consent" aria-label="Before you open this">
      <h2>Before you open this</h2>
      <ul className="consent-list">
        <li>
          <CameraIcon />
          <span>
            To show this, your camera checks your surroundings for as long as it is open. The check runs on
            this device: the camera picture is not recorded and never leaves it.
          </span>
        </li>
        {hasRestriction(pkg.restrictions, 'NO_EXT_RECORDING') && <li><PhoneIcon /><span>It also checks that no other phone is in view.</span></li>}
        {hasRestriction(pkg.restrictions, 'ALLOWED_LOCATION') && <li><PinIcon /><span>It also checks where you are, so your browser will ask for your location.</span></li>}
        {needsDisplay && <li><ScreenIcon /><span>It also checks that no second screen or projector is connected, so your browser may ask to see your screens.</span></li>}
        {/* Security review (WBS 15.6): an automatic unlock request carries a summary of the check, so say what it holds. */}
        <li>
          <LockIcon />
          <span>
            If it cannot be shown, the sender is asked to unlock it and is told which rule was not met and how many
            people the camera saw{hasRestriction(pkg.restrictions, 'ALLOWED_LOCATION') ? ', and where you are' : ''}.
          </span>
        </li>
      </ul>
      {recordSa && (
        <fieldset className="checklist question">
          <legend>The sender may want to see your surroundings if you ask them to unlock this. Allow that?</legend>
          <label><input type="radio" name="record-sa" checked={keepPicture === true} onChange={() => setKeepPicture(true)} /> Yes</label>
          <label><input type="radio" name="record-sa" checked={keepPicture === false} onChange={() => setKeepPicture(false)} /> No</label>
        </fieldset>
      )}
      <div className="actions">
        <button type="button" className="secondary" onClick={onDecline}>Not now</button>
        {/* Under RECORD_SA the question must be answered either way before the camera starts. */}
        <button type="button" disabled={asking || (recordSa && keepPicture === null)} onClick={() => void accept()}>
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
  // Start from the permit in force the server stored (WBS 12.4): answers given while this device was offline still apply.
  const [permit, setPermit] = useState<PermitResponse | null>(pkg.permit ?? null);
  // The same permit with the count of answers behind it; a pushed or re-read permit is applied only if it is newer.
  const held = useRef<PermitInForce>({ permit: pkg.permit ?? null, seq: pkg.permitSeq ?? 0 });
  const [decision, setDecision] = useState<AccessDecision | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  // The push channel; while it is down an answer from the sender cannot arrive, so none is assumed.
  const [linked, setLinked] = useState(true);
  // The picture consent: asked at open under RECORD_SA, and again if the sender's answer first brings RECORD_SA in.
  const [recordSa, setRecordSa] = useState(consent.recordSa);
  const askRecordSa = hasRestriction(effectiveRestrictions(pkg.restrictions, permit), 'RECORD_SA') !== undefined && recordSa === undefined;

  const session = useViewerSession(pkg, assessor, self, recordSa, permit, api, unwrap, (d: AccessDecision, _s: ViewerState) => setDecision(d));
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
  useEffect(() => {
    let live = true;
    /** Puts a permit in force and tells the session what the sender decided: a denial conceals, anything else changes the set. */
    const adopt = (next: PermitInForce, answer: PermitResponse | null): void => {
      held.current = next;
      setPermit(next.permit);
      const said = answer ?? next.permit;
      sendRef.current(said?.decision === 'DENY' ? { kind: 'PERMIT_DENIED' } : { kind: 'PERMIT_GRANTED', removed: said?.decision === 'REMOVE' ? said.remove : [] });
    };
    /** Applies one pushed answer on top of the permit held; one that skips a number means a push was missed, so read again. */
    const apply = (answer: PermitResponse, seq: number): void => {
      const outcome = applyAnswer(held.current, answer, seq);
      if (outcome.kind === 'applied') adopt(outcome.inForce, answer);
      else if (outcome.kind === 'gap') reread();
    };
    // The server keeps the permit and revoked state but replays no push, so a return to connected re-reads them.
    // What it returns is applied only if it is newer than what is held, so a slow read never undoes a later push.
    const reread = (): void => {
      api.getPackage(pkg.id).then((view) => {
        if (!live) return;
        if (view.revoked) sendRef.current({ kind: 'REVOKED' });
        else if (view.permit && (view.permitSeq ?? 0) > held.current.seq) adopt({ permit: view.permit, seq: view.permitSeq ?? 0 }, null);
      }, () => {});
    };
    const resync = onReconnect(reread);
    const stop = api.connect((message) => {
      if (message.channel !== 'recipient' || message.packageId !== pkg.id) return;
      if ('revoked' in message) sendRef.current({ kind: 'REVOKED' });
      else if ('permit' in message) apply(message.permit, message.seq);
    }, (up) => { setLinked(up); resync(up); });
    return () => { live = false; stop(); };
  }, [api, pkg.id]);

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

  const lines = overlayLines(pkg, permit, session.state, decision, online, cameraError, askRecordSa);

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
      {askRecordSa && (
        <fieldset className="checklist">
          <legend>The sender now wants to see your surroundings if you ask them to unlock this. Allow that?</legend>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setRecordSa(false)}>No</button>
            <button type="button" onClick={() => setRecordSa(true)}>Yes</button>
          </div>
        </fieldset>
      )}
      {/* Every check runs on this device, so what is open stays under them; only the sender's word has to come over the link. */}
      {!linked && (
        <p className="note" role="status">
          Reconnecting to the server. What is open keeps being checked on this device, but a withdrawal or an answer from the sender only takes effect once the connection is back.
        </p>
      )}
      {consent.screenList === false && (
        <p className="note">Your browser did not share the list of screens, so this app cannot confirm that no second screen is connected. It may stay hidden for that reason.</p>
      )}
      <div className="camera-row">
        <video ref={videoRef} playsInline muted className="gv-camera" />
        <p className="note camera-label">Your camera. The picture stays on this device.</p>
      </div>
      <div className="actions">
        <button type="button" className="secondary" onClick={close}>Close</button>
      </div>
    </section>
  );
}

/** What the concealing overlay says for the current state, in the recipient's words (NFR-19). */
export function overlayLines(
  pkg: PackageView, permit: PermitResponse | null, state: ViewerState, decision: AccessDecision | null,
  online: boolean, cameraError: string | null, askingConsent = false,
): string[] {
  if (state === 'REVOKED') return ['The sender withdrew this.'];
  if (state === 'CLOSED') return ['Closed.'];
  if (cameraError) return [cameraError];
  if (askingConsent) return ['The sender changed what this needs. Answer the question below to continue.'];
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
