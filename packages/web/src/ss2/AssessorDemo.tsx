import { useEffect, useRef, useState } from 'react';
import type { SituationalAssessment } from '@guarded-view/core';
import { createBrowserAssessor, type BrowserAssessor } from './browserAssessor.ts';

/**
 * The M3 demo for SS2 and the Stage R instrument (BLUEPRINT Stage 4). Ticks every 2 s, asks the
 * assessor for everything except a frame, and shows the raw assessment plus running latency
 * percentiles. No content, no keys, no SS3: this screen only proves what the sensors report.
 */

const TICK_MS = 2000;
const REQUEST = { needLocation: true, needDisplay: true, needObjects: false, keepFrame: false } as const;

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

export function AssessorDemo() {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'running'>('idle');
  const [latest, setLatest] = useState<SituationalAssessment | null>(null);
  const [ticks, setTicks] = useState(0);
  const [latencies, setLatencies] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const assessorRef = useRef<BrowserAssessor | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    if (phase !== 'running') return;
    const id = setInterval(async () => {
      const assessor = assessorRef.current;
      if (!assessor || busyRef.current) return;
      busyRef.current = true;
      try {
        const a = await assessor.assess(REQUEST);
        setLatest(a);
        setTicks((n) => n + 1);
        if (a.camera.status === 'ok') setLatencies((xs) => [...xs, a.camera.inferenceMs]);
      } catch (e) {
        setError(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      } finally {
        busyRef.current = false;
      }
    }, TICK_MS);
    return () => clearInterval(id);
  }, [phase]);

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

  async function stop() {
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
        <div style={{ marginBlock: '0.5rem' }}>
          {phase !== 'running' ? (
            <button onClick={start} disabled={phase === 'starting' || !window.isSecureContext}>
              {phase === 'starting' ? 'Starting...' : 'Start'}
            </button>
          ) : (
            <button onClick={stop}>Stop</button>
          )}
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
          </tbody>
        </table>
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
