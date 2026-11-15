import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ScriptedAssessor, assessmentWithFaces } from '@guarded-view/core';
import type {
  AccessDecision, Assessor, KeyRefusal, PackageView, PermitResponse, SituationalAssessment,
  SourceEvent, ViewerState,
} from '@guarded-view/core';
import { auditRecords, resetAudit } from './audit.ts';
import { installKeyGate, resetKeyGate, type KeyGate } from './keyGate.ts';
import { TICK_MS, useViewerSession, type ViewerApi, type ViewerSession } from './useViewerSession.ts';

/*
 * The ordering contract lives at the top of `core/src/viewerMachine.ts` and its five numbered points
 * are marked in `useViewerSession.ts`. These tests are the proof for each one. The key gate is a
 * recording stand-in installed through the SS3 port (`keyGate.ts`), because SS1's real gate is
 * Stage 3 and not written yet; see DECISIONS.md 2026-09-20.
 */

const PKG: PackageView = {
  id: 'pkg-1',
  senderId: 'christopher',
  createdAt: 1_700_000_000_000,
  contentType: 'text/plain',
  title: 'note',
  restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] },
  restrictionDigest: 'deadbeef',
  iv: 'AAAAAAAAAAAAAAAA',
  ciphertext: 'Q0lQSEVS',
  revoked: false,
  viewerTotal: 0,
};

const STALE: SituationalAssessment = {
  at: 0,
  camera: { status: 'stale', faces: [], frame: { width: 640, height: 480 }, inferenceMs: 0 },
};

/** One log for the gate and for every committed render, so the ordering between them is assertable. */
let log: string[] = [];

interface GateHarness {
  gate: KeyGate;
  hold(on: boolean): void;
  resolveHeld(): void;
}

function recordingGate(): GateHarness {
  let released = 0;
  let holding = false;
  const held: Array<() => void> = [];
  const gate: KeyGate = {
    armGate() {
      log.push('gate arm');
    },
    release() {
      released += 1;
      const url = `blob:${released}`;
      log.push(`gate release ${url}`);
      if (!holding) return Promise.resolve(url);
      return new Promise<string>((resolve) => {
        held.push(() => resolve(url));
      });
    },
    conceal() {
      // What the user could still be looking at when the key is dropped. Contract 1 says VISIBLE.
      log.push(`gate conceal dom=${container?.textContent ?? ''}`);
    },
    disarmGate() {
      log.push('gate disarm');
    },
  };
  return {
    gate,
    hold: (on) => {
      holding = on;
    },
    /** Resolves the oldest outstanding release, so an overtaken one can be resolved on its own. */
    resolveHeld: () => {
      held.shift()?.();
    },
  };
}

type Mocked = ReturnType<typeof vi.fn>;
type FakeApi = ViewerApi & { requestKey: Mocked; sendEvent: Mocked; reportViewers: Mocked };

function fakeApi(overrides: Partial<Record<keyof ViewerApi, Mocked>> = {}): FakeApi {
  return {
    requestKey: vi.fn(() => Promise.resolve('wrapped')),
    sendEvent: vi.fn(() => Promise.resolve()),
    reportViewers: vi.fn(() => Promise.resolve()),
    ...overrides,
  } as unknown as FakeApi;
}

const kindsSent = (api: FakeApi): string[] =>
  api.sendEvent.mock.calls.map((c: unknown[]) => (c[1] as SourceEvent).kind);
const refusalKinds = (api: FakeApi): string[] =>
  kindsSent(api).filter(k => k === 'REFUSED' || k === 'PERMIT_REQUEST');

interface HarnessProps {
  pkg: PackageView;
  assessor: Assessor | null;
  viewerId: string;
  recordSaConsent: boolean | undefined;
  permit: PermitResponse | null;
  api: ViewerApi;
  unwrap: (wrapped: string) => Promise<CryptoKey>;
  onDecision: (d: AccessDecision, state: ViewerState) => void;
  capture: (s: ViewerSession) => void;
}

let lastFrame = '';

function Harness(props: HarnessProps): ReturnType<typeof createElement> {
  const session = useViewerSession(
    props.pkg, props.assessor, props.viewerId, props.recordSaConsent,
    props.permit, props.api, props.unwrap, props.onDecision,
  );
  props.capture(session);
  const frame = `${session.state}|${session.objectUrl ?? '-'}`;
  if (frame !== lastFrame) {
    lastFrame = frame;
    log.push(`render ${frame}`);
  }
  // Committed to the DOM so the gate can read what the user can still see. Contract 1.
  return createElement('span', null, frame);
}

interface Harnessed {
  session(): ViewerSession;
  states: ViewerState[];
  decisions: AccessDecision[];
  api: FakeApi;
  rerender(patch: Partial<HarnessProps>): Promise<void>;
  unmount(): Promise<void>;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function tick(times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TICK_MS);
    });
  }
}

async function mount(opts: {
  assessor?: Assessor;
  pkg?: PackageView;
  api?: FakeApi;
  unwrap?: (wrapped: string) => Promise<CryptoKey>;
  permit?: PermitResponse | null;
  recordSaConsent?: boolean | undefined;
  viewerId?: string;
} = {}): Promise<Harnessed> {
  const api = opts.api ?? fakeApi();
  const states: ViewerState[] = [];
  const decisions: AccessDecision[] = [];
  let current: ViewerSession | null = null;
  let props: HarnessProps = {
    pkg: opts.pkg ?? PKG,
    assessor: opts.assessor ?? new ScriptedAssessor([assessmentWithFaces(1)]),
    viewerId: opts.viewerId ?? 'brian',
    recordSaConsent: opts.recordSaConsent,
    permit: opts.permit ?? null,
    api,
    unwrap: opts.unwrap ?? vi.fn(() => Promise.resolve({} as CryptoKey)),
    onDecision: (d, s) => {
      decisions.push(d);
      states.push(s);
    },
    capture: (s) => {
      current = s;
    },
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container as HTMLDivElement);
    root.render(createElement(Harness, props));
  });
  await settle();
  return {
    session: () => current as unknown as ViewerSession,
    states,
    decisions,
    api,
    rerender: async (patch) => {
      props = { ...props, ...patch };
      await act(async () => {
        root?.render(createElement(Harness, props));
      });
      await settle();
    },
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    },
  };
}

/** Contract 1, the standing assertion: no committed frame outside VISIBLE ever carried a URL. */
function noUrlOutsideVisible(): void {
  for (const line of log) {
    const m = /^render (\w+)\|(.+)$/.exec(line);
    if (m && m[1] !== 'VISIBLE') expect(`${m[1]} ${m[2]}`).toBe(`${m[1]} -`);
  }
}

const indexOf = (needle: string): number => log.findIndex((l) => l.startsWith(needle));

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
  log = [];
  lastFrame = '';
  resetAudit();
  installKeyGate(recordingGate().gate);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  resetKeyGate();
  vi.useRealTimers();
});

describe('SS3 viewer session', () => {
  it.each(['CLOSE', 'REVOKED'] as const)('FR-24: %s during key fetch never arms or decrypts', async kind => {
    let finish!: (key: string) => void;
    const api = fakeApi({ requestKey: vi.fn(() => new Promise<string>(resolve => { finish = resolve; })) });
    const h = await mount({ api });
    await act(async () => h.session().send({ kind }));
    finish('late-key');
    await settle();
    expect(log.some(item => item === 'gate arm' || item.startsWith('gate release'))).toBe(false);
  });

  it('FR-24: close during unwrap cannot re-arm the disarmed gate', async () => {
    let finish!: (key: CryptoKey) => void;
    const h = await mount({ unwrap: () => new Promise<CryptoKey>(resolve => { finish = resolve; }) });
    await act(async () => h.session().send({ kind: 'CLOSE' }));
    finish({} as CryptoKey);
    await settle();
    expect(log.some(item => item === 'gate arm' || item.startsWith('gate release'))).toBe(false);
  });

  it('FR-22, NFR-02: the assessment repeats every 2000 ms, inside the 3000 ms ceiling', async () => {
    expect(TICK_MS).toBe(2000);
    expect(TICK_MS).toBeLessThanOrEqual(3000);
    const assessor = new ScriptedAssessor([assessmentWithFaces(1)]);
    const spy = vi.spyOn(assessor, 'assess');
    await mount({ assessor });
    expect(spy).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TICK_MS - 1);
    });
    expect(spy).toHaveBeenCalledTimes(1);
    await tick(3);
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it('FR-20, FR-23, NFR-14: the M3 demo through the hook, faces 1 1 2 1 gives CONCEALED VISIBLE VISIBLE CONCEALED VISIBLE', async () => {
    const assessor = new ScriptedAssessor([
      assessmentWithFaces(1), assessmentWithFaces(1), assessmentWithFaces(2), assessmentWithFaces(1),
    ]);
    const h = await mount({ assessor });
    await tick(3);
    expect(['CONCEALED', ...h.states]).toEqual([
      'CONCEALED', 'VISIBLE', 'VISIBLE', 'CONCEALED', 'VISIBLE',
    ]);
    noUrlOutsideVisible();
  });

  it('contract 1 (FR-16, FR-23, NFR-11): leaving VISIBLE conceals and drops the object URL before the state change is observable', async () => {
    const assessor = new ScriptedAssessor([assessmentWithFaces(1), assessmentWithFaces(2)]);
    await mount({ assessor });
    expect(log).toContain('render VISIBLE|blob:1');
    const before = log.length;
    await tick();
    const after = log.slice(before);
    const concealCall = after.findIndex((l) => l.startsWith('gate conceal'));
    const firstNonVisibleRender = after.findIndex(
      (l) => l.startsWith('render ') && !l.startsWith('render VISIBLE'),
    );
    expect(concealCall).toBeGreaterThanOrEqual(0);
    expect(firstNonVisibleRender).toBeGreaterThanOrEqual(0);
    expect(concealCall).toBeLessThan(firstNonVisibleRender);
    // The committed DOM at the moment the key was dropped: still the displayed frame.
    expect(after[concealCall]).toBe('gate conceal dom=VISIBLE|blob:1');
    noUrlOutsideVisible();
  });

  it('contract 2 (FR-20, patent col. 4 ll. 19-22): no key is fetched and no gate armed before the first allowing decision', async () => {
    const assessor = new ScriptedAssessor([assessmentWithFaces(2), assessmentWithFaces(1)]);
    const h = await mount({ assessor });
    expect(h.api.requestKey).not.toHaveBeenCalled();
    expect(log).not.toContain('gate arm');
    await tick();
    // The allowing decision comes first, then the key, then the gate, then the frame that shows it.
    expect(h.states).toEqual(['CONCEALED', 'VISIBLE']);
    expect(h.api.requestKey).toHaveBeenCalledTimes(1);
    expect(indexOf('gate arm')).toBeLessThan(indexOf('gate release'));
    expect(indexOf('gate release')).toBeLessThan(indexOf('render VISIBLE'));
  });

  it('contract 2: the key is fetched once per session, not once per return to VISIBLE', async () => {
    const assessor = new ScriptedAssessor([
      assessmentWithFaces(1), assessmentWithFaces(2), assessmentWithFaces(1),
    ]);
    const h = await mount({ assessor });
    await tick(2);
    expect(h.states.at(-1)).toBe('VISIBLE');
    expect(h.api.requestKey).toHaveBeenCalledTimes(1);
    expect(log.filter((l) => l === 'gate arm')).toHaveLength(1);
    expect(log.filter((l) => l.startsWith('gate release'))).toHaveLength(2);
  });

  it('contract 3 (FR-23, FR-24, NFR-11): a release that resolves after the state left VISIBLE is concealed and discarded', async () => {
    const g = recordingGate();
    installKeyGate(g.gate);
    g.hold(true);
    const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]) });
    expect(log).toContain('gate release blob:1');
    expect(h.session().objectUrl).toBeNull();
    await act(async () => {
      h.session().send({ kind: 'REVOKED' });
    });
    await act(async () => {
      g.resolveHeld();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(h.session().state).toBe('REVOKED');
    expect(h.session().objectUrl).toBeNull();
    expect(log.filter((l) => l.startsWith('gate conceal')).length).toBeGreaterThanOrEqual(2);
    noUrlOutsideVisible();
  });

  it('contract 4 (FR-21, NFR-21): a throw inside a tick conceals', async () => {
    let calls = 0;
    const assessor: Assessor = {
      assess: () => {
        calls += 1;
        return calls === 1
          ? Promise.resolve(assessmentWithFaces(1))
          : Promise.reject(new Error('sensor gone'));
      },
      stop: () => Promise.resolve(),
    };
    const h = await mount({ assessor });
    expect(h.session().state).toBe('VISIBLE');
    await tick();
    expect(h.session().state).toBe('CONCEALED');
    expect(h.session().objectUrl).toBeNull();
    expect(log.some((l) => l.startsWith('gate conceal'))).toBe(true);
    noUrlOutsideVisible();
  });

  it('contract 4 (FR-16, NFR-11): unmounting while VISIBLE conceals and disarms the gate', async () => {
    const assessor = new ScriptedAssessor([assessmentWithFaces(1)]);
    const stop = vi.spyOn(assessor, 'stop');
    const h = await mount({ assessor });
    expect(h.session().state).toBe('VISIBLE');
    const before = log.length;
    await h.unmount();
    const after = log.slice(before);
    expect(after.some((l) => l.startsWith('gate conceal'))).toBe(true);
    expect(after).toContain('gate disarm');
    expect(stop).toHaveBeenCalled();
  });

  it('NFR-09: an assessment that stops returning results conceals', async () => {
    const assessor = new ScriptedAssessor([assessmentWithFaces(1), STALE]);
    const h = await mount({ assessor });
    expect(h.session().state).toBe('VISIBLE');
    await tick();
    expect(h.decisions.at(-1)?.allow).toBe(false);
    expect(h.session().objectUrl).toBeNull();
    expect(h.session().state).not.toBe('VISIBLE');
    noUrlOutsideVisible();
  });

  it('contract 5 (FR-25, claim 1 step 4): the refusal and the permit request go out once per refusal', async () => {
    const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(2)]) });
    await tick(2);
    expect(kindsSent(h.api)).toEqual(['REFUSED', 'PERMIT_REQUEST']);
    expect(h.session().state).toBe('AWAITING_SOURCE_PERMIT');
  });

  it('contract 5 (FR-25): the marker resets on PERMIT_GRANTED, so the next refusal asks again', async () => {
    const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(2)]) });
    expect(h.session().state).toBe('AWAITING_SOURCE_PERMIT');
    await act(async () => {
      h.session().send({ kind: 'PERMIT_GRANTED', removed: [] });
    });
    await tick();
    expect(kindsSent(h.api)).toEqual(['REFUSED', 'PERMIT_REQUEST', 'REFUSED', 'PERMIT_REQUEST']);
  });

  it('contract 5 (FR-25): the marker resets on re-entering VISIBLE', async () => {
    const assessor = new ScriptedAssessor([
      assessmentWithFaces(2), assessmentWithFaces(1), assessmentWithFaces(2),
    ]);
    const h = await mount({ assessor });
    await tick(2);
    expect(refusalKinds(h.api)).toEqual(['REFUSED', 'PERMIT_REQUEST', 'REFUSED', 'PERMIT_REQUEST']);
  });

  it('FR-25, NFR-23: the permit request contains control fields only', async () => {
    const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(2)]) });
    const call = h.api.sendEvent.mock.calls.find(
      (c: unknown[]) => (c[1] as SourceEvent).kind === 'PERMIT_REQUEST',
    );
    const event = call?.[1] as Extract<SourceEvent, { kind: 'PERMIT_REQUEST' }>;
    expect(Object.keys(event).sort()).toEqual(['at', 'kind', 'unmet', 'viewerId']);
    expect(event.unmet).toEqual(['NUM_VIEWERS']);
    expect('frameJpeg' in event).toBe(false);
  });

  it('NFR-22: an offline device sends no permit request and stays concealed', async () => {
    const original = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    try {
      const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(2)]) });
      await tick();
      expect(h.api.sendEvent).not.toHaveBeenCalled();
      expect(h.session().state).toBe('CONCEALED');
    } finally {
      delete (navigator as unknown as Record<string, unknown>).onLine;
      if (original) Object.defineProperty(Navigator.prototype, 'onLine', original);
    }
  });

  it('patent (2), FR-19: the running viewer total is reported to the server only when it rises', async () => {
    const assessor = new ScriptedAssessor([
      assessmentWithFaces(1), assessmentWithFaces(2), assessmentWithFaces(2),
    ]);
    const h = await mount({ assessor });
    await tick(2);
    expect(h.api.reportViewers.mock.calls).toEqual([[PKG.id, 1], [PKG.id, 2]]);
  });

  it('FR-15, FR-24: a refused key after an allowing decision ends the session', async () => {
    const api = fakeApi({
      requestKey: vi.fn(() => Promise.resolve({ refused: true, reason: 'REVOKED' } as KeyRefusal)),
    });
    const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]), api });
    expect(h.session().state).toBe('REVOKED');
    expect(h.session().objectUrl).toBeNull();
    expect(log).not.toContain('gate release blob:1');
    noUrlOutsideVisible();
  });

  it('contract 5 (FR-25, patent 744-746): after the sender denies, the same refusal is not sent again', async () => {
    const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(2)]) });
    expect(h.session().state).toBe('AWAITING_SOURCE_PERMIT');
    await act(async () => {
      h.session().send({ kind: 'PERMIT_DENIED' });
    });
    expect(h.session().state).toBe('CONCEALED');
    await tick(2);
    expect(kindsSent(h.api)).toEqual(['REFUSED', 'PERMIT_REQUEST']);
  });

  it('contract 1, contract 3 (FR-23, NFR-11): a permit arriving mid-release conceals and the old release is discarded', async () => {
    const g = recordingGate();
    installKeyGate(g.gate);
    g.hold(true);
    const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]) });
    expect(log).toContain('gate release blob:1');
    await h.rerender({ permit: { decision: 'DENY' } });
    expect(log).toContain('gate conceal dom=VISIBLE|-');
    expect(h.session().objectUrl).toBeNull();
    expect(log).toContain('gate release blob:2');
    await act(async () => {
      g.resolveHeld();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(h.session().objectUrl).toBeNull();
    await act(async () => {
      g.resolveHeld();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(h.session().objectUrl).toBe('blob:2');
    noUrlOutsideVisible();
  });

  it('FR-21, invariant 2: with no key gate installed the session never displays content', async () => {
    resetKeyGate();
    const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]) });
    await tick();
    expect(h.session().objectUrl).toBeNull();
    expect(h.session().state).not.toBe('VISIBLE');
  });

  describe('hidden page (ROADMAP open item 8)', () => {
    let visibility: 'visible' | 'hidden' = 'visible';
    const setVisibility = (v: 'visible' | 'hidden', notify: boolean): void => {
      visibility = v;
      if (notify) document.dispatchEvent(new Event('visibilitychange'));
    };
    beforeEach(() => {
      visibility = 'visible';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    });
    afterEach(() => {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    });

    it.each([true, false])('NFR-11: a page that hides while VISIBLE conceals and is not released again until visible (event=%s)', async notify => {
      const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]) });
      expect(h.session().state).toBe('VISIBLE');
      const concealsBefore = log.filter(l => l.startsWith('gate conceal')).length;
      await act(async () => { setVisibility('hidden', notify); });
      if (notify) {
        expect(h.session().state).toBe('CONCEALED');
        expect(h.session().objectUrl).toBeNull();
      }
      await tick(3);
      expect(h.session().state).toBe('CONCEALED');
      expect(h.session().objectUrl).toBeNull();
      expect(log.filter(l => l.startsWith('gate release'))).toHaveLength(1);
      expect(log.filter(l => l.startsWith('gate conceal')).length).toBeGreaterThan(concealsBefore);
      expect(h.api.requestKey).toHaveBeenCalledTimes(1);
      await act(async () => { setVisibility('visible', true); });
      await tick();
      expect(h.session().state).toBe('VISIBLE');
      expect(h.session().objectUrl).toBe('blob:2');
      noUrlOutsideVisible();
    });

    it('NFR-11: a page hidden from the start never fetches the key or releases', async () => {
      visibility = 'hidden';
      const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]) });
      await tick(2);
      expect(h.api.requestKey).not.toHaveBeenCalled();
      expect(log.some(l => l === 'gate arm' || l.startsWith('gate release'))).toBe(false);
      expect(h.session().state).toBe('CONCEALED');
      expect(kindsSent(h.api)).toEqual([]);
    });
  });

  describe('RECORD_SA frame (invariant 4)', () => {
    const SA_PKG: PackageView = { ...PKG, restrictions: { version: 1, restrictions: [{ type: 'RECORD_SA' }] } };
    const withFrame = (): SituationalAssessment => ({ ...assessmentWithFaces(1), frameJpeg: new Uint8Array([1, 2, 3]) });
    const spyKeep = (assessor: Assessor): boolean[] => {
      const seen: boolean[] = [];
      const real = assessor.assess.bind(assessor);
      assessor.assess = (req) => { seen.push(req.keepFrame); return real(req); };
      return seen;
    };
    const noFrameBytes = (h: Harnessed): void => {
      const all = [...h.api.sendEvent.mock.calls, ...h.api.reportViewers.mock.calls, ...h.api.requestKey.mock.calls];
      expect(JSON.stringify(all)).not.toContain('frameJpeg');
      for (const call of all) for (const arg of call as unknown[]) expect(arg instanceof Uint8Array).toBe(false);
    };

    it('FR-05, FR-20: RECORD_SA with consent keeps the frame and the package can open; nothing transmits it', async () => {
      const assessor = new ScriptedAssessor([withFrame()]);
      const seen = spyKeep(assessor);
      const h = await mount({ pkg: SA_PKG, assessor, recordSaConsent: true });
      expect(seen[0]).toBe(true);
      expect(h.session().state).toBe('VISIBLE');
      await tick();
      noFrameBytes(h);
    });

    it.each([false, undefined])('NFR-24: RECORD_SA without consent (%s) keeps no frame and stays concealed', async consent => {
      const assessor = new ScriptedAssessor([withFrame()]);
      const seen = spyKeep(assessor);
      const h = await mount({ pkg: SA_PKG, assessor, recordSaConsent: consent });
      expect(seen[0]).toBe(false);
      expect(h.session().state).not.toBe('VISIBLE');
    });

    it('NFR-24: no RECORD_SA restriction means keepFrame is false even with consent', async () => {
      const assessor = new ScriptedAssessor([assessmentWithFaces(1)]);
      const seen = spyKeep(assessor);
      await mount({ assessor, recordSaConsent: true });
      expect(seen[0]).toBe(false);
    });

    it('FR-25: a REMOVEd RECORD_SA stops keeping the frame', async () => {
      const assessor = new ScriptedAssessor([withFrame()]);
      const seen = spyKeep(assessor);
      await mount({ pkg: SA_PKG, assessor, recordSaConsent: true, permit: { decision: 'REMOVE', remove: ['RECORD_SA'] } });
      expect(seen[0]).toBe(false);
    });
  });

  describe('audit trail (FR-17, NFR-12)', () => {
    const sentEvents = (api: FakeApi): SourceEvent[] => api.sendEvent.mock.calls.map((c: unknown[]) => c[1] as SourceEvent);

    it('DISPLAYED goes out once after the content is shown, CONCEALED once with the unmet types after it is hidden', async () => {
      const assessor = new ScriptedAssessor([assessmentWithFaces(1), assessmentWithFaces(1), assessmentWithFaces(2)]);
      const h = await mount({ assessor });
      expect(sentEvents(h.api).map(e => e.kind)).toEqual(['DISPLAYED']);
      await tick(2);
      const events = sentEvents(h.api);
      expect(events.map(e => e.kind)).toEqual(['DISPLAYED', 'CONCEALED', 'REFUSED', 'PERMIT_REQUEST']);
      expect(events[1]).toMatchObject({ kind: 'CONCEALED', viewerId: 'brian', unmet: ['NUM_VIEWERS'] });
      expect(Object.keys(events[0] as object).sort()).toEqual(['at', 'kind', 'viewerId']);
      expect(auditRecords().length).toBeGreaterThan(0);
    });

    it('DISPLAYED is not sent while the key is still being fetched', async () => {
      let finish!: (key: string) => void;
      const api = fakeApi({ requestKey: vi.fn(() => new Promise<string>(resolve => { finish = resolve; })) });
      await mount({ api });
      expect(kindsSent(api)).toEqual([]);
      finish('wrapped');
      await settle();
      expect(kindsSent(api)).toEqual(['DISPLAYED']);
    });

    it('the content is concealed before the CONCEALED report is made', async () => {
      const api = fakeApi();
      api.sendEvent.mockImplementation((_id: string, e: SourceEvent) => {
        log.push(`send ${e.kind}`);
        return Promise.resolve();
      });
      const h = await mount({ api });
      await act(async () => { h.session().send({ kind: 'CLOSE' }); });
      expect(indexOf('gate conceal')).toBeGreaterThanOrEqual(0);
      expect(indexOf('gate conceal')).toBeLessThan(indexOf('send CONCEALED'));
    });

    it('a failing report neither changes the viewer state nor throws into the tick, and is retried', async () => {
      let fail = true;
      const api = fakeApi({
        sendEvent: vi.fn(() => (fail ? Promise.reject(new Error('offline')) : Promise.resolve())),
      });
      const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]), api });
      expect(h.session().state).toBe('VISIBLE');
      fail = false;
      await tick();
      expect(h.session().state).toBe('VISIBLE');
      expect(kindsSent(api)).toEqual(['DISPLAYED', 'DISPLAYED']);
      await tick();
      expect(kindsSent(api)).toEqual(['DISPLAYED', 'DISPLAYED']);
    });

    it('a synchronous throw from the report cannot stop the conceal', async () => {
      const api = fakeApi({ sendEvent: vi.fn(() => { throw new Error('boom'); }) });
      const assessor = new ScriptedAssessor([assessmentWithFaces(1), assessmentWithFaces(2)]);
      const h = await mount({ assessor, api });
      await tick();
      expect(h.session().state).not.toBe('VISIBLE');
      expect(h.session().objectUrl).toBeNull();
    });
  });

  describe('viewer total report', () => {
    it('patent (2): a failed report is retried on a later tick', async () => {
      let fail = true;
      const api = fakeApi({ reportViewers: vi.fn(() => (fail ? Promise.reject(new Error('offline')) : Promise.resolve())) });
      await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]), api });
      fail = false;
      await tick(2);
      expect(api.reportViewers.mock.calls).toEqual([[PKG.id, 1], [PKG.id, 1]]);
    });

    it('patent (2): a failed report never loosens the local limit', async () => {
      const api = fakeApi({ reportViewers: vi.fn(() => Promise.reject(new Error('offline'))) });
      const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1), assessmentWithFaces(2)]), api });
      await tick(2);
      expect(h.decisions.at(-1)?.allow).toBe(false);
    });

    it('patent (2): a higher total stored by the server (a second device) is adopted, so MAX_VIEWERS tightens', async () => {
      const pkg: PackageView = { ...PKG, restrictions: { version: 1, restrictions: [{ type: 'MAX_VIEWERS', max: 3 }] } };
      const api = fakeApi({ reportViewers: vi.fn(() => Promise.resolve(5)) });
      const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1)]), pkg, api });
      expect(h.decisions.at(-1)?.allow).toBe(true);
      await tick();
      expect(h.decisions.at(-1)?.allow).toBe(false);
      // The adopted total is not reported back as if it were new.
      expect(api.reportViewers.mock.calls).toEqual([[PKG.id, 1]]);
    });

    it('patent (2): a stored total that is lower than the local one changes nothing', async () => {
      const pkg: PackageView = { ...PKG, restrictions: { version: 1, restrictions: [{ type: 'MAX_VIEWERS', max: 3 }] } };
      const api = fakeApi({ reportViewers: vi.fn(() => Promise.resolve(0)) });
      const h = await mount({ assessor: new ScriptedAssessor([assessmentWithFaces(1), assessmentWithFaces(2), assessmentWithFaces(3)]), pkg, api });
      await tick(3);
      expect(h.decisions.at(-1)?.allow).toBe(true);
      expect(api.reportViewers.mock.calls.map((c: unknown[]) => c[1])).toEqual([1, 2, 3]);
    });

    it('a late failure of an older report does not resend a total a newer report confirmed', async () => {
      const rejects: Array<() => void> = [];
      let n = 0;
      const api = fakeApi({
        reportViewers: vi.fn(() => (++n === 1
          ? new Promise<void>((_, reject) => { rejects.push(() => reject(new Error('late'))); })
          : Promise.resolve())),
      });
      const assessor = new ScriptedAssessor([assessmentWithFaces(1), assessmentWithFaces(2)]);
      await mount({ assessor, api });
      await tick();
      expect(api.reportViewers.mock.calls.map((c: unknown[]) => c[1])).toEqual([1, 2]);
      await act(async () => { rejects[0]?.(); await vi.advanceTimersByTimeAsync(0); });
      await tick();
      expect(api.reportViewers.mock.calls.map((c: unknown[]) => c[1])).toEqual([1, 2]);
    });
  });
});
