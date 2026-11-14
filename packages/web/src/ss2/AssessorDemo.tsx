import { useEffect, useRef, useState } from 'react';
import {
  createKeyReleaseGate,
  type AccessDecision,
  type DisplayAssessment,
  type ObjectAssessment,
  type EvaluationContext,
  type RestrictionSet,
  type SituationalAssessment,
} from '@guarded-view/core';
import { createBrowserAssessor, type BrowserAssessor } from './browserAssessor.ts';
import { requestScreenDetails } from './display.ts';

/**
 * The M3 demo for SS2 and the Stage R instrument (BLUEPRINT Stage 4). Ticks every 2 s, asks the
 * assessor for everything except a frame, and shows the raw assessment plus running latency
 * percentiles. Also evaluates restrictions and demonstrates the local M9 gate using an ephemeral demo key.
 */

const TICK_MS = 2000;
const REQUEST = { needLocation: true, needDisplay: true, needObjects: true, keepFrame: false } as const;
const TEST_RESTRICTIONS: RestrictionSet = {
  version: 1,
  restrictions: [
    { type: 'NUM_VIEWERS', max: 1 },
    { type: 'NO_EXT_DISPLAY' },
  ],
};

const TEST_CONTEXT: EvaluationContext = {
  viewerId: 'fergie',
  viewerTally: { total: 0, lastCount: 0 },
  online: navigator.onLine,
  faceScoreThreshold: 0.5, objectScoreThreshold: 0.5,
};
function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] ?? null;
}

function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function screensText(d: DisplayAssessment | undefined): string {
  if (!d) return '-';
  if (!d.screens) return `unavailable: ${d.status === 'ok' ? 'not granted or API absent' : d.status}`;
  return `${d.screens.length} (${d.screens.map((x) => (x.isInternal ? 'internal' : 'external')).join(', ')})`;
}

function objectsText(o: ObjectAssessment | undefined): string {
  if (!o) return '-';
  if (o.status !== 'ok') return 'no check: detector unavailable';
  return o.detections.length > 0 ? o.detections.map((d) => `${d.label} ${d.score.toFixed(2)}`).join(', ') : 'none seen';
}

export function AssessorDemo() {
  const [identityType, setIdentityType] = useState<'ALLOW_PEOPLE' | 'DENY_PEOPLE'>('ALLOW_PEOPLE');
  const [viewerId, setViewerId] = useState('fergie');
  const locationCenterRef = useRef<{ lat: number; lon: number } | null>(null);
  const [keyReleased, setKeyReleased] = useState(false);
  const gateRef = useRef(createKeyReleaseGate(() => crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  )));
  const [phase, setPhase] = useState<'idle' | 'starting' | 'running'>('idle');
  const [latest, setLatest] = useState<SituationalAssessment | null>(null);
  const [decision, setDecision] = useState<AccessDecision | null>(null);
  const [locationTestEnabled, setLocationTestEnabled] = useState(false);
  const [ticks, setTicks] = useState(0);
  const [latencies, setLatencies] = useState<number[]>([]);
  const [screensAsk, setScreensAsk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const assessorRef = useRef<BrowserAssessor | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    if (phase !== 'running') return;
    let active = true;
    const id = setInterval(async () => {
      const assessor = assessorRef.current;
      if (!assessor || busyRef.current) return;
      busyRef.current = true;
      try {
        const a = await assessor.assess(REQUEST);
        setLatest(a);

        if (!active) return;
        let restrictions: RestrictionSet = {
          version: 1,
          restrictions: [
            ...TEST_RESTRICTIONS.restrictions,
            { type: identityType, people: ['fergie'] },
          ],
        };
        if (locationTestEnabled) {
          if (!locationCenterRef.current && a.location?.status === 'ok' &&
            a.location.lat !== undefined && a.location.lon !== undefined) {
            locationCenterRef.current = { lat: a.location.lat, lon: a.location.lon };
          }
          // Keep the restriction when location is unavailable so the gate fails closed.
          const center = locationCenterRef.current ?? { lat: 0, lon: 0 };
          restrictions = {
            version: 1,
            restrictions: [...restrictions.restrictions, {
              type: 'ALLOWED_LOCATION', ...center, radiusM: 100,
            }],
          };
        }
        const result = await gateRef.current.assessAndRelease(restrictions, a, {
          ...TEST_CONTEXT, viewerId, online: navigator.onLine,
        });
        if (!active) return;
        setDecision(result.decision);
        // Only status enters React state; the ephemeral CryptoKey is dropped after this tick.
        setKeyReleased(result.key !== null);
        setTicks((n) => n + 1);
        if (a.camera.status === 'ok') setLatencies((xs) => [...xs, a.camera.inferenceMs]);
      } catch (e) {
        gateRef.current.conceal();
        if (!active) return;
        setKeyReleased(false);
        setDecision(null);
        setError(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      } finally {
        busyRef.current = false;
      }
    }, TICK_MS);
    return () => {
      active = false;
      clearInterval(id);
      gateRef.current.conceal();
    };
  }, [phase, locationTestEnabled, identityType, viewerId]);

  useEffect(() => () => void assessorRef.current?.stop(), []);

  async function start() {
    if (!videoRef.current) return;
    setPhase('starting');
    setError(null);
    try {
      assessorRef.current = await createBrowserAssessor(videoRef.current);
      setPhase('running');
    } catch (e) {
      setError(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      setPhase('idle');
    }
  }

  async function askScreens() {
    setScreensAsk((await requestScreenDetails()) ? 'granted' : 'unavailable or refused');
  }

  async function stop() {
    gateRef.current.conceal();
    setKeyReleased(false);
    setDecision(null);
    setPhase('idle');
    await assessorRef.current?.stop();
    assessorRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setPhase('idle');
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const p50 = median(sorted);
  const p95 = percentile(sorted, 95);
  const cam = latest?.camera;

  return (
    <main>
      <h1>SS2 assessor demo</h1>
      <p>
        Secure context: <span className={window.isSecureContext ? 'ok' : 'bad'}>{window.isSecureContext ? 'yes' : 'NO'}</span>
        {' · '}tick every {TICK_MS} ms
      </p>

      <section className="card">
        <strong>14.2 identity and M9 local key gate</strong>
        <p>Demo account selection; this does not authenticate a user. SS1 broker integration is pending.</p>
        <label>
          Account{' '}
          <select value={viewerId} disabled={phase !== 'idle'} onChange={(e) => setViewerId(e.target.value)}>
            <option value="fergie">fergie</option>
            <option value="mallory">mallory</option>
          </select>
        </label>{' '}
        <label>
          Restriction (list contains fergie){' '}
          <select value={identityType} disabled={phase !== 'idle'} onChange={(e) =>
            setIdentityType(e.target.value === 'ALLOW_PEOPLE' ? 'ALLOW_PEOPLE' : 'DENY_PEOPLE')}>
            <option value="ALLOW_PEOPLE">ALLOW_PEOPLE</option>
            <option value="DENY_PEOPLE">DENY_PEOPLE</option>
          </select>
        </label>
        <p className={keyReleased ? 'ok' : 'bad'}>
          {keyReleased ? 'Demo key released under ALLOW' : 'Demo key withheld'}
        </p>
        <p>The demo creates a non-extractable AES-GCM key only after all restrictions pass.</p>
      </section>

      <section className="card">
        <div style={{ marginBlock: '0.5rem' }}>
          {phase !== 'running' ? (
            <button onClick={start} disabled={phase === 'starting' || !window.isSecureContext}>
              {phase === 'starting' ? 'Starting...' : 'Start'}
            </button>
          ) : (
            <button onClick={stop}>Stop</button>
          )}

          <button
            onClick={() => {
              gateRef.current.conceal();
              locationCenterRef.current = null;
              setKeyReleased(false);
              setDecision(null);
              setLocationTestEnabled((enabled) => !enabled);
            }}
            style={{ marginLeft: '0.5rem' }}
          >
            {locationTestEnabled ? 'Disable location test' : 'Enable location test (100 m from first fix)'}
          </button>
          <button onClick={askScreens} style={{ marginLeft: '0.5rem' }}>
            Allow screen details{screensAsk ? ` (${screensAsk})` : ''}
          </button>
        </div>
        {error && <p className="bad">{error}</p>}
        <video ref={videoRef} playsInline muted hidden={phase === 'idle'} />
      </section>

      <section className="card">
        <strong>Latest assessment</strong> {ticks > 0 && <span>(tick {ticks})</span>}
        <table>
          <tbody>
            <tr>
              <td>camera.status</td>
              <td className={cam?.status === 'ok' ? 'ok' : cam ? 'bad' : ''}>{cam?.status ?? '-'}</td>
            </tr>
            <tr>
              <td>faces</td>
              <td>{cam ? cam.faces.length : '-'}</td>
            </tr>
            <tr>
              <td>face scores</td>
              <td>{cam && cam.faces.length > 0 ? cam.faces.map((f) => f.score.toFixed(2)).join(', ') : '-'}</td>
            </tr>
            <tr>
              <td>frame</td>
              <td>{cam ? `${cam.frame.width}×${cam.frame.height}` : '-'}</td>
            </tr>
            <tr>
              <td>inferenceMs</td>
              <td>{cam?.status === 'ok' ? cam.inferenceMs : '-'}</td>
            </tr>
            <tr>
              <td>location.status</td>
              <td>
                {latest?.location?.status ?? '-'}
                {latest?.location?.status === 'ok' && ` (±${Math.round(latest.location.accuracyM ?? 0)} m)`}
              </td>
            </tr>
            <tr>
              <td>display.status</td>
              <td>
                {latest?.display?.status ?? '-'}
                {latest?.display?.status === 'ok' && ` (isExtended: ${String(latest.display.isExtended)})`}
              </td>
            </tr>
            <tr>
              <td>display.screens</td>
              <td>{screensText(latest?.display)}</td>
            </tr>
            <tr>
              <td>objects</td>
              <td className={latest?.objects?.status === 'unavailable' ? 'bad' : ''}>{objectsText(latest?.objects)}</td>
            </tr>
          </tbody>
        </table>
      </section>
      <section className="card">
        <strong>Restriction decision</strong>

        {!decision ? (
          <p>Waiting for assessment...</p>
        ) : (
          <>
            <h2 className={decision.allow ? 'ok' : 'bad'}>
              {decision.allow ? 'ACCESS ALLOWED' : 'ACCESS REFUSED'}
            </h2>

            <table>
              <tbody>
                {decision.verdicts.map((verdict) => (
                  <tr key={verdict.type}>
                    <td>{verdict.type}</td>
                    <td>{verdict.status}</td>
                    <td>{verdict.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <p>Decision latency: {decision.latencyMs.toFixed(2)} ms</p>
          </>
        )}
      </section>
      <section className="card">
        <strong>inferenceMs over {latencies.length} ok ticks</strong>
        <table>
          <tbody>
            <tr>
              <td>median</td>
              <td>{p50 ?? '-'}</td>
            </tr>
            <tr>
              <td>p95</td>
              <td>{p95 ?? '-'}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </main>
  );
}
