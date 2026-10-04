import { useEffect, useState } from 'react';
import {
  ScriptedAssessor, assessmentWithFaces, generateContentKey,
  type AccessDecision, type PackageView, type ViewerState,
} from '@guarded-view/core';
import { installKeyGate, resetKeyGate, type KeyGate } from './keyGate.ts';
import { SecureRenderer } from './SecureRenderer.tsx';
import { useViewerSession, type ViewerApi } from './useViewerSession.ts';
import { DEMO_SAMPLE_TYPE, demoSampleBytes } from './demoSample.ts';

/**
 * `?demo=ss3`: the M3 demo for SS3 with the other three subsystems absent. A scripted assessor plays
 * faces 1, 1, 2, 1 through the real hook and the real renderer. The gate below does no decryption;
 * it is labelled on screen and installed only while this page is mounted.
 */

const SCRIPT = [1, 1, 2, 1];

const PKG: PackageView = {
  id: 'demo-ss3',
  senderId: 'demo-sender',
  createdAt: 0,
  contentType: DEMO_SAMPLE_TYPE,
  title: 'Sample protected photo',
  restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] },
  restrictionDigest: 'demo',
  iv: '',
  ciphertext: '',
  revoked: false,
  viewerTotal: 0,
};

const API: ViewerApi = {
  requestKey: () => Promise.resolve('demo-wrapped-key'),
  sendEvent: () => Promise.resolve(),
  reportViewers: () => Promise.resolve(),
};

function demoGate(): KeyGate {
  let url: string | null = null;
  const drop = (): void => {
    if (url) URL.revokeObjectURL(url);
    url = null;
  };
  return {
    armGate() {},
    release() {
      drop();
      url = URL.createObjectURL(new Blob([demoSampleBytes()], { type: DEMO_SAMPLE_TYPE }));
      return Promise.resolve(url);
    },
    conceal: drop,
    disarmGate: drop,
  };
}

const unwrap = (): Promise<CryptoKey> => generateContentKey();

export function RendererDemo() {
  const [run, setRun] = useState(0);
  const [assessor, setAssessor] = useState<ScriptedAssessor | null>(null);
  const [history, setHistory] = useState<string[]>([]);

  useEffect(() => {
    installKeyGate(demoGate());
    return () => resetKeyGate();
  }, []);

  useEffect(() => {
    setHistory([]);
    setAssessor(new ScriptedAssessor(SCRIPT.map((n) => assessmentWithFaces(n))));
  }, [run]);

  const onDecision = (d: AccessDecision, s: ViewerState): void => {
    setHistory((h) => [...h, `${d.allow ? 'allow' : `refuse (${d.unmet.join(', ')})`} → ${s}`]);
  };
  const session = useViewerSession(PKG, assessor, 'demo-viewer', undefined, null, API, unwrap, onDecision);

  return (
    <main>
      <h1>SS3 renderer demo</h1>
      <p className="bad">Demo gate: no decryption, shows a bundled sample. Scripted faces, not the camera.</p>
      <section className="card">
        <strong>State</strong> <span className={session.state === 'VISIBLE' ? 'ok' : 'bad'}>{session.state}</span>
        <div style={{ marginBlock: '0.75rem' }}>
          <SecureRenderer state={session.state} objectUrl={session.objectUrl} contentType={PKG.contentType} send={session.send} alt={PKG.title} />
        </div>
        <button onClick={() => setRun((r) => r + 1)}>Replay faces {SCRIPT.join(', ')}</button>
      </section>
      <section className="card">
        <strong>Ticks</strong>
        <ol>
          {history.map((h, i) => (
            <li key={i}>
              faces {SCRIPT[Math.min(i, SCRIPT.length - 1)]}: {h}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
