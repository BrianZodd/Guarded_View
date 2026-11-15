import { useEffect, useRef, useState } from 'react';
import {
  describeUnmet, hasRestriction,
  type AccessDecision, type AssessmentRequest, type Assessor, type PackageView, type RestrictionSet,
  type SituationalAssessment, type SourceEvent, type ViewerState,
} from '@guarded-view/core';
import { createBrowserAssessor } from '../ss2/browserAssessor.ts';
import { installKeyGate, resetKeyGate } from './keyGate.ts';
import { createLocalKeyGate, sealLocalPackage } from './localKeyGate.ts';
import { SecureRenderer } from './SecureRenderer.tsx';
import { useViewerSession, type ViewerApi } from './useViewerSession.ts';
import { DEMO_SAMPLE_TYPE, demoSampleBytes } from './demoSample.ts';

/**
 * `?demo=e2e` (WBS 13.1, first slice): the real pipeline on one device. The real camera and BlazeFace
 * (SS2) feed the real engine, machine and tick loop (SS3); the content is really encrypted and only
 * decrypted by the gate after an allowing decision. The one stand-in is the demo gate and broker,
 * labelled on screen, because Stages 3 and 7 are not on main.
 */

const SET: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };

/** What the status strip may show. Counts and timings only: no frame, no content, no key. */
interface Readout {
  camera: string;
  faces: number;
  inferenceMs: number;
}

/** Wraps SS2's assessor to copy the readout out; the assessment itself passes through untouched. */
function observed(inner: Assessor, onReadout: (r: Readout) => void): Assessor {
  return {
    async assess(req: AssessmentRequest): Promise<SituationalAssessment> {
      const sa = await inner.assess(req);
      onReadout({ camera: sa.camera.status, faces: sa.camera.faces.length, inferenceMs: sa.camera.inferenceMs });
      return sa;
    },
    stop: () => inner.stop(),
  };
}

function reasonText(pkg: PackageView, d: AccessDecision | null): string {
  if (!d) return 'waiting for the first check';
  if (d.allow) return 'allowed: every restriction satisfied';
  const v = d.verdicts.find((x) => x.status !== 'SATISFIED');
  const r = v ? hasRestriction(pkg.restrictions, v.type) : undefined;
  return v && r ? `${v.reason}: ${describeUnmet(r, v.reason)}` : 'concealed';
}

export function E2EDemo() {
  const [pkg, setPkg] = useState<PackageView | null>(null);
  const [assessor, setAssessor] = useState<Assessor | null>(null);
  const [phase, setPhase] = useState<'sealing' | 'ready' | 'starting' | 'running'>('sealing');
  const [readout, setReadout] = useState<Readout | null>(null);
  const [sent, setSent] = useState<SourceEvent['kind'][]>([]);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef<CryptoKey | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    installKeyGate(createLocalKeyGate());
    let cancelled = false;
    void sealLocalPackage(demoSampleBytes(), DEMO_SAMPLE_TYPE, SET, `demo-e2e-${crypto.randomUUID()}`)
      .then(({ pkg: sealed, key }) => {
        if (cancelled) return;
        keyRef.current = key;
        setPkg(sealed);
        setPhase('ready');
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      keyRef.current = null;
      resetKeyGate();
    };
  }, []);

  // The broker stand-in: the "wrapped key" is a handle, and unwrap hands the gate the key only when
  // the hook asks, which is after the first allowing decision (ordering contract 2).
  const api: ViewerApi = {
    requestKey: () => Promise.resolve('local-demo-handle'),
    sendEvent: (_id, event) => {
      setSent((s) => [...s, event.kind]);
      return Promise.resolve();
    },
    reportViewers: () => Promise.resolve(),
  };
  const unwrap = (): Promise<CryptoKey> =>
    keyRef.current ? Promise.resolve(keyRef.current) : Promise.reject(new Error('no key'));

  const [decision, setDecision] = useState<AccessDecision | null>(null);
  const onDecision = (d: AccessDecision, _s: ViewerState): void => setDecision(d);

  const session = useViewerSession(
    pkg ?? PLACEHOLDER, pkg ? assessor : null, 'this-device', undefined, null, api, unwrap, onDecision,
  );

  async function start(): Promise<void> {
    if (!videoRef.current) return;
    setPhase('starting');
    setError(null);
    try {
      const inner = await createBrowserAssessor(videoRef.current);
      setAssessor(observed(inner, setReadout));
      setPhase('running');
    } catch (e) {
      setError(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      setPhase('ready');
    }
  }

  const visible = session.state === 'VISIBLE';

  return (
    <main>
      <h1>End-to-end demo, one device</h1>
      <p className="bad">
        Demo key gate: this device encrypts and decrypts its own sample. The real camera and checks run;
        the key broker and the second device are not part of this slice.
      </p>

      <section className="card">
        <div className="gv-strip">
          <span>state <b className={visible ? 'ok' : 'bad'}>{session.state}</b></span>
          <span>camera <b>{readout?.camera ?? '-'}</b></span>
          <span>faces <b>{readout ? readout.faces : '-'}</b></span>
          <span>inferenceMs <b>{readout?.camera === 'ok' ? readout.inferenceMs : '-'}</b></span>
        </div>
        <div className="gv-strip">
          <span>restriction <b>only one person in front of the screen</b></span>
        </div>
        <div className="gv-strip">
          <span>last decision <b>{pkg ? reasonText(pkg, decision) : '-'}</b></span>
        </div>
        {sent.length > 0 && (
          <div className="gv-strip">
            <span>events raised, not delivered anywhere in this one-device demo <b>{sent.join(', ')}</b></span>
          </div>
        )}
        <div style={{ marginBlock: '0.75rem' }}>
          <SecureRenderer
            state={session.state}
            objectUrl={session.objectUrl}
            contentType={pkg?.contentType ?? DEMO_SAMPLE_TYPE}
            send={session.send}
            alt="Sample protected photo"
            overlay={phase === 'running' ? 'Content concealed' : 'Content is encrypted. Start the camera to check your surroundings.'}
          />
        </div>
        {phase !== 'running' && (
          <button onClick={() => void start()} disabled={phase !== 'ready' || !window.isSecureContext}>
            {phase === 'sealing' ? 'Encrypting...' : phase === 'starting' ? 'Starting...' : 'Start camera'}
          </button>
        )}
        {error && <p className="bad">{error}</p>}
      </section>

      <section className="card">
        <strong>Camera</strong> <span>(stays on this device; nothing is recorded)</span>
        <video ref={videoRef} playsInline muted className="gv-camera" hidden={phase === 'sealing' || phase === 'ready'} />
      </section>
    </main>
  );
}

/** Never evaluated: the hook gets a null assessor until the real package is sealed. */
const PLACEHOLDER: PackageView = {
  id: 'pending', senderId: '', createdAt: 0, contentType: DEMO_SAMPLE_TYPE, title: '', restrictions: SET,
  restrictionDigest: '', iv: '', ciphertext: '', revoked: false, viewerTotal: 0,
};
