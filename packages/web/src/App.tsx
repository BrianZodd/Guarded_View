import { useEffect, useRef, useState } from 'react';
import { describeRestriction, type RestrictionSet } from '@guarded-view/core';
import { AssessorDemo } from './ss2/AssessorDemo.tsx';
import { RendererDemo } from './ss3/RendererDemo.tsx';
import { E2EDemo } from './ss3/E2EDemo.tsx';

/** `?demo=ss2`, `?demo=ss3` and `?demo=e2e` show the demos (BLUEPRINT Stages 4, 5, 8) until Stage 6 replaces this file. */
const demo = new URLSearchParams(location.search).get('demo');

export function App() {
  if (demo === 'ss2') return <AssessorDemo />;
  if (demo === 'ss3') return <RendererDemo />;
  if (demo === 'e2e') return <E2EDemo />;
  return <SetupCheck />;
}

/**
 * Stage 0 smoke test. Proves the three things everything else depends on, from the phone:
 * the page is a secure context, the API is reachable through the Vite proxy, and the front
 * camera opens. Replaced by the real authoring flow and viewer in Stage 6 of BLUEPRINT.md.
 */

const sample: RestrictionSet = {
  version: 1,
  restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'NO_EXT_DISPLAY' }],
};

type Health = { ok: boolean; node: string; restrictionTypes: string[] };

function SetupCheck() {
  const [health, setHealth] = useState<Health | 'error' | null>(null);
  const [camera, setCamera] = useState<'idle' | 'starting' | 'live' | string>('idle');
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setHealth('error'));
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  async function startCamera() {
    setCamera('starting');
    try {
      // FR-04: front camera only. FR-06: this call is the platform's consent prompt.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCamera('live');
    } catch (e) {
      setCamera(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    }
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera('idle');
  }

  const secure = window.isSecureContext;

  return (
    <main>
      <h1>Guarded View: setup check</h1>

      <section className="card">
        <strong>Secure context</strong>{' '}
        <span className={secure ? 'ok' : 'bad'}>{secure ? 'yes' : 'NO'}</span>
        <div>
          Origin <code>{location.origin}</code>
        </div>
        {!secure && (
          <p className="bad">
            Camera and location will not work here. Load the app over HTTPS with the mkcert certificate
            installed on this device (README, HTTPS for the phone).
          </p>
        )}
      </section>

      <section className="card">
        <strong>API</strong>{' '}
        {health === null && <span>checking...</span>}
        {health === 'error' && <span className="bad">unreachable (is the server running?)</span>}
        {health && health !== 'error' && (
          <span className="ok">
            ok, server on Node {health.node}, {health.restrictionTypes.length} restriction types
          </span>
        )}
      </section>

      <section className="card">
        <strong>Front camera</strong> <span className={camera === 'live' ? 'ok' : ''}>{camera}</span>
        <div style={{ marginBlock: '0.5rem' }}>
          {camera !== 'live' ? (
            <button onClick={startCamera} disabled={camera === 'starting' || !secure}>
              Open camera
            </button>
          ) : (
            <button onClick={stopCamera}>Stop camera</button>
          )}
        </div>
        <video ref={videoRef} playsInline muted hidden={camera !== 'live'} />
      </section>

      <section className="card">
        <strong>Core package</strong>
        <ul>
          {sample.restrictions.map((r) => (
            <li key={r.type}>
              <code>{r.type}</code>: {describeRestriction(r)}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
