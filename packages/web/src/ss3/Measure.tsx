import { useEffect, useMemo, useRef, useState } from 'react';
import {
  evaluate,
  observedOf,
  reduceViewer,
  startTally,
  tallyViewers,
  type AssessmentRequest,
  type RestrictionSet,
  type ViewerState,
} from '@guarded-view/core';
import { createBrowserAssessor, type BrowserAssessor } from '../ss2/browserAssessor.ts';
import {
  SITUATIONS, RATE_RULE, expectedFor, line, pct, recordText, situationLines, summarize, toCsv, toJson,
  type Meta, type SituationId, type TickRecord,
} from './measureReport.ts';
import { DEFAULT_FACE_THRESHOLD, DEFAULT_OBJECT_THRESHOLD, TICK_MS } from './useViewerSession.ts';

/**
 * The on-device measurement screen (BLUEPRINT Stage 9, `?demo=measure`). Runs the real assessor and
 * the real engine on the viewer's schedule and keeps only numbers. It makes no network call and asks
 * for no frame (keepFrame is false), so nothing here can leave the device (invariants 3, 4).
 * It does not decrypt: "VISIBLE" is the state machine's answer, not a rendered photo.
 */

function download(name: string, mime: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function Measure() {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'running'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [ticks, setTicks] = useState<TickRecord[]>([]);
  const [state, setState] = useState<ViewerState>('CONCEALED');
  const [situation, setSituation] = useState<SituationId>('settling');
  const [withPhone, setWithPhone] = useState(false);
  const [faceThreshold, setFaceThreshold] = useState(DEFAULT_FACE_THRESHOLD);
  const [objectThreshold, setObjectThreshold] = useState(DEFAULT_OBJECT_THRESHOLD);
  const [runKind, setRunKind] = useState<Meta['phase']>('calibration');
  const [device, setDevice] = useState('');
  const [build, setBuild] = useState('');
  const [copied, setCopied] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const assessorRef = useRef<BrowserAssessor | null>(null);
  const situationRef = useRef<SituationId>('settling');
  const changeMark = useRef<number | null>(null);
  const restoreMark = useRef<number | null>(null);
  // Tick numbers and the clock origin run on across Stop and Start, so one export never repeats an id.
  const tickCount = useRef(0);
  const origin = useRef<number | null>(null);

  useEffect(() => { situationRef.current = situation; }, [situation]);
  useEffect(() => () => void assessorRef.current?.stop(), []);

  useEffect(() => {
    if (phase !== 'running') return;
    const assessor = assessorRef.current;
    if (!assessor) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const set: RestrictionSet = {
      version: 1,
      restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, ...(withPhone ? [{ type: 'NO_EXT_RECORDING' as const }] : [])],
    };
    const req: AssessmentRequest = { needLocation: false, needDisplay: false, needObjects: withPhone, keepFrame: false };
    origin.current ??= performance.now();
    const runStart = origin.current;
    let lastStart: number | null = null;
    let tally = startTally(0);
    let current: ViewerState = 'CONCEALED';

    // Same shape as useViewerSession: one tick after another, the next scheduled when this one ends.
    const tick = async (): Promise<void> => {
      const startedAt = performance.now();
      const gapMs = lastStart === null ? null : startedAt - lastStart;
      lastStart = startedAt;
      tickCount.current += 1;
      const situationNow = situationRef.current;
      const base = { n: tickCount.current, situation: situationNow, expected: expectedFor(situationNow, withPhone), startMs: startedAt - runStart, gapMs };
      let rec: TickRecord;
      try {
        const sa = await assessor.assess(req);
        const assessMs = performance.now() - startedAt;
        if (document.visibilityState === 'hidden') throw new Error('page hidden');
        const d = evaluate(set, sa, {
          viewerId: 'measure', viewerTally: tally, online: navigator.onLine,
          faceScoreThreshold: faceThreshold, objectScoreThreshold: objectThreshold,
        }, startedAt, performance.now());
        tally = tallyViewers(tally, sa, faceThreshold);
        const prev = current;
        current = reduceViewer(current, { kind: 'DECISION', decision: d });
        const now = performance.now();
        const left = prev === 'VISIBLE' && current !== 'VISIBLE';
        const entered = prev !== 'VISIBLE' && current === 'VISIBLE';
        rec = {
          ...base,
          cameraStatus: sa.camera.status,
          faceCount: sa.camera.faces.filter((f) => f.score >= faceThreshold).length,
          faceScores: sa.camera.faces.map((f) => Math.round(f.score * 1000) / 1000),
          objects: sa.objects?.status === 'ok' ? sa.objects.detections.map((o) => ({ label: o.label, score: Math.round(o.score * 1000) / 1000 })) : null,
          inferenceMs: sa.camera.status === 'ok' ? sa.camera.inferenceMs : null,
          assessMs, decisionMs: d.latencyMs, allow: d.allow, observed: observedOf(d), unmet: d.unmet, state: current,
          concealMs: left ? now - startedAt : null,
          changeToConcealMs: left && changeMark.current !== null ? now - changeMark.current : null,
          changeToRestoreMs: entered && restoreMark.current !== null ? now - restoreMark.current : null,
          error: null,
        };
        if (left) changeMark.current = null;
        if (entered) restoreMark.current = null;
      } catch (e) {
        // Doubt conceals: a failed tick is a refusal, recorded but never counted as a decision.
        current = reduceViewer(current, { kind: 'DECISION', decision: { at: Date.now(), allow: false, verdicts: [], unmet: [], latencyMs: 0 } });
        rec = {
          ...base, cameraStatus: 'error', faceCount: 0, faceScores: [], objects: null, inferenceMs: null,
          assessMs: performance.now() - startedAt, decisionMs: 0, allow: false, observed: 'UNKNOWN', unmet: [],
          state: current, concealMs: null, changeToConcealMs: null, changeToRestoreMs: null,
          error: e instanceof Error ? e.message : String(e),
        };
      }
      if (cancelled) return;
      setTicks((xs) => [...xs, rec]);
      setState(current);
      timer = setTimeout(() => void tick(), TICK_MS);
    };
    void tick();
    return () => { cancelled = true; clearTimeout(timer); };
    // Settings are locked until results are cleared, so every tick shares one configuration.
  }, [phase, withPhone, faceThreshold, objectThreshold]);

  async function start(): Promise<void> {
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

  async function stop(): Promise<void> {
    setPhase('idle');
    setState('CONCEALED');
    await assessorRef.current?.stop();
    assessorRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function clearRun(): void {
    setTicks([]);
    tickCount.current = 0;
    origin.current = null;
    changeMark.current = null;
    restoreMark.current = null;
  }

  const summary = useMemo(() => summarize(ticks), [ticks]);
  const meta: Meta = {
    phase: runKind,
    build: build.trim() || 'not stated',
    device: device.trim() || 'not stated',
    browser: navigator.userAgent,
    configuration: `NUM_VIEWERS 1${withPhone ? ' + NO_EXT_RECORDING' : ''}, face threshold ${faceThreshold}, object threshold ${objectThreshold}, tick ${TICK_MS} ms`,
  };
  const today = new Date().toISOString().slice(0, 10);
  const text = useMemo(() => recordText(meta, ticks, today), [ticks, runKind, build, device, withPhone, faceThreshold, objectThreshold]);
  const running = phase === 'running';
  const locked = running || phase === 'starting' || ticks.length > 0;
  const labelled = ticks.filter((t) => t.expected !== null).length;

  async function copyText(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied');
    } catch {
      setCopied('Copy was blocked: select the text and copy it by hand');
    }
  }

  return (
    <main>
      <h1>Measurement screen</h1>
      <p>
        Secure context: <span className={window.isSecureContext ? 'ok' : 'bad'}>{window.isSecureContext ? 'yes' : 'NO'}</span>
        {' · '}tick every {TICK_MS} ms · numbers only, nothing stored as an image and nothing sent anywhere
      </p>

      <section className="card">
        <strong>Run</strong>
        <p>
          <label>Run type{' '}
            <select value={runKind} disabled={locked} onChange={(e) => setRunKind(e.target.value === 'validation' ? 'validation' : 'calibration')}>
              <option value="calibration">calibration (tuning thresholds)</option>
              <option value="validation">validation (held-out, thresholds fixed)</option>
            </select>
          </label>
        </p>
        <p><label>Device model <input value={device} disabled={locked} onChange={(e) => setDevice(e.target.value)} placeholder="as written on the phone or laptop" /></label></p>
        <p><label>Build or commit <input value={build} disabled={locked} onChange={(e) => setBuild(e.target.value)} placeholder="short commit id" /></label></p>
        <p>
          <label><input type="checkbox" checked={withPhone} disabled={locked} onChange={(e) => setWithPhone(e.target.checked)} />{' '}
            Add NO_EXT_RECORDING (runs the object detector as well)</label>
        </p>
        <p>
          <label>Face threshold <input type="number" min={0} max={1} step={0.05} value={faceThreshold} disabled={locked}
            onChange={(e) => setFaceThreshold(Number(e.target.value))} style={{ width: '5rem' }} /></label>{' '}
          <label>Object threshold <input type="number" min={0} max={1} step={0.05} value={objectThreshold} disabled={locked}
            onChange={(e) => setObjectThreshold(Number(e.target.value))} style={{ width: '5rem' }} /></label>
        </p>
        {!running ? (
          <button onClick={start} disabled={phase === 'starting' || !window.isSecureContext}>{phase === 'starting' ? 'Starting...' : 'Start'}</button>
        ) : (
          <button onClick={stop}>Stop</button>
        )}{' '}
        <button onClick={clearRun} disabled={running || ticks.length === 0}>Clear results</button>
        {ticks.length > 0 && !running && <p>Settings are locked while results exist so an export describes one configuration. Clear results to change them.</p>}
        {error && <p className="bad">{error}</p>}
        <video ref={videoRef} playsInline muted hidden={phase === 'idle'} style={{ maxHeight: '10rem' }} />
      </section>

      <section className="card">
        <strong>True situation right now</strong>
        <p>Set this before you change what is in front of the camera, and leave it for several ticks. Ticks under &quot;Settling&quot; are recorded but not counted.</p>
        {SITUATIONS.map((s) => (
          <p key={s.id} style={{ margin: '0.25rem 0' }}>
            <label><input type="radio" name="situation" checked={situation === s.id} onChange={() => setSituation(s.id)} /> {s.text}</label>
          </p>
        ))}
        <p>
          <button onClick={() => { changeMark.current = performance.now(); }} disabled={!running}>Mark: a person or phone just appeared</button>{' '}
          <button onClick={() => { restoreMark.current = performance.now(); }} disabled={!running}>Mark: back to normal</button>
        </p>
        <p>Marked times include your reaction time. State: <strong className={state === 'VISIBLE' ? 'ok' : 'bad'}>{state}</strong>; ticks {ticks.length}, labelled {labelled}.</p>
      </section>

      <section className="card">
        <strong>Timing (NFR-01, NFR-02, NFR-10)</strong>
        <table>
          <tbody>
            <tr><td>{line('Inference ms', summary.inferenceMs)}</td></tr>
            <tr><td>{line('Decision latency ms', summary.decisionMs)}</td></tr>
            <tr><td>decisions within 2000 ms: {pct(summary.decisionsWithin2s)} of all ticks (a tick that threw counts as not within)</td></tr>
            <tr><td>{line('Tick gap ms', summary.gapMs)}</td></tr>
            <tr><td>gaps over 3000 ms: {summary.gapsAbove3s}</td></tr>
            <tr><td>{line('Assessment start to conceal ms', summary.concealMs)}</td></tr>
            <tr><td>{line('Marked change to conceal ms', summary.changeToConcealMs)}</td></tr>
            <tr><td>{line('Marked return to VISIBLE ms', summary.changeToRestoreMs)}</td></tr>
          </tbody>
        </table>
        <p>The return time stops at the state machine: key release and drawing the photo are not in it. Targets: 95% of decisions within 2000 ms, no gap over 3000 ms, restore within 5000 ms. Judge them on 100 or more ticks, not on this table alone.</p>
      </section>

      <section className="card">
        <strong>Decision against the true situation (NFR-07, NFR-08)</strong>
        <ul>
          {situationLines(summary.confusion).map((l) => <li key={l}>{l}</li>)}
        </ul>
        <p>
          NFR-07 false accept {pct(summary.confusion.falseAccept)}
          {' · '}NFR-08 false reject {pct(summary.confusion.falseReject)} ({summary.confusion.falseRejectErrored} of them ticks that threw)
        </p>
        <p>{RATE_RULE}</p>
        {summary.errors > 0 && <p className="bad">{summary.errors} tick(s) threw and concealed.</p>}
      </section>

      <section className="card">
        <strong>Export</strong>
        <p>
          <button disabled={ticks.length === 0} onClick={() => download(`gv-measure-${today}.json`, 'application/json', toJson(meta, ticks, new Date().toISOString()))}>Download JSON</button>{' '}
          <button disabled={ticks.length === 0} onClick={() => download(`gv-measure-${today}.csv`, 'text/csv', toCsv(ticks))}>Download CSV</button>{' '}
          <button disabled={ticks.length === 0} onClick={() => void copyText()}>Copy text for TEST-RECORD.md</button>
          {copied && <span> {copied}</span>}
        </p>
        <textarea readOnly value={ticks.length === 0 ? '' : text} rows={9} style={{ width: '100%' }} />
      </section>
    </main>
  );
}
