import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  ScriptedAssessor, assessmentWithFaces, encryptContent, generateContentKey,
} from '@guarded-view/core';
import type {
  AccessDecision, AssessmentRequest, Assessor, PackageView, PermitResponse, RestrictionSet, SituationalAssessment,
  ViewerState,
} from '@guarded-view/core';
import { resetKeyGate } from './keyGate.ts';
import { TICK_MS, useViewerSession, type ViewerApi, type ViewerSession } from './useViewerSession.ts';

/*
 * M11: content opens when permitted and conceals when conditions fail.
 * M14: each of the nine patent restriction types, one at a time, through the same viewer.
 *
 * Unlike useViewerSession.test.ts, nothing here is a stand-in for the parts that decide or decrypt:
 * the package is really encrypted with AES-256-GCM, the session drives SS1's real key gate
 * (`ss1/keyGate.ts`, the default behind `ss3/keyGate.ts`), and every decision comes from the shared
 * engine. Only the camera/location/display readings are scripted (ScriptedAssessor) and the server
 * is a fake that hands back the content key. Object URLs are recorded because jsdom has none.
 */

const VIEWER = 'fergie@example.com';
const HOME = { lat: 26.3725, lon: -80.1016 };
const SECRET = 'M11 protected content';

const RESTRICTIONS: RestrictionSet = {
  version: 1,
  restrictions: [
    { type: 'NUM_VIEWERS', max: 1 },
    { type: 'ALLOW_PEOPLE', people: [VIEWER] },
    { type: 'ALLOWED_LOCATION', ...HOME, radiusM: 100 },
    { type: 'NO_EXT_RECORDING' },
    { type: 'NO_EXT_DISPLAY' },
  ],
};

/** One confident viewer, at HOME, on the built-in screen, nothing recording. Every condition met. */
const ok = (over: Partial<SituationalAssessment> = {}, faces = 1): SituationalAssessment =>
  assessmentWithFaces(faces, {
    location: { status: 'ok', lat: HOME.lat, lon: HOME.lon, accuracyM: 10 },
    display: { status: 'ok', isExtended: false, screens: [{ isInternal: true }] },
    objects: { status: 'ok', detections: [] },
    ...over,
  });

const SECOND_PERSON = ok({}, 2);
/** Content is hidden in both: CONCEALED, and AWAITING_SOURCE_PERMIT while the sender is asked (patent 724-728). */
const HIDDEN: ViewerState[] = ['CONCEALED', 'AWAITING_SOURCE_PERMIT'];
const NOBODY = ok({}, 0);
const CAMERA_DENIED = ok({ camera: { status: 'denied', faces: [], frame: { width: 640, height: 480 }, inferenceMs: 0 } });
const CAMERA_STALE = ok({ camera: { status: 'stale', faces: [], frame: { width: 640, height: 480 }, inferenceMs: 0 } });
const AWAY = ok({ location: { status: 'ok', lat: HOME.lat + 0.01, lon: HOME.lon, accuracyM: 10 } });
const NO_LOCATION = ok({ location: { status: 'unavailable' } });
const PHONE = ok({ objects: { status: 'ok', detections: [{ label: 'cell phone', score: 0.9 }] } });
const PROJECTOR = ok({ display: { status: 'ok', isExtended: true, screens: [{ isInternal: true }, { isInternal: false }] } });

// ---- object URLs: jsdom has none, so record them and keep the Blob to read back ----
let blobs = new Map<string, Blob>();
let created: string[] = [];
let revoked: string[] = [];
const readBlob = (b: Blob): Promise<string> => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsText(b);
});

// ---- harness ----
let root: Root | null = null;
let container: HTMLDivElement | null = null;

interface Run {
  session(): ViewerSession;
  states: ViewerState[];
  decisions: AccessDecision[];
  requestKey: ReturnType<typeof vi.fn>;
  sendEvent: ReturnType<typeof vi.fn>;
  answer(permit: PermitResponse): Promise<void>;
}

let current: ViewerSession | null = null;

// WebCrypto runs on real time, outside the faked timers, and a busy CI runner can take many I/O turns
// to finish it. settle() therefore counts calls still running instead of guessing a number of turns.
const realSetTimeout = globalThis.setTimeout;
const SUBTLE_METHODS = ['encrypt', 'decrypt', 'importKey', 'exportKey', 'unwrapKey', 'wrapKey', 'generateKey', 'digest'] as const;
let inFlight = 0;
let cryptoDelayMs = 0;

async function settle(): Promise<void> {
  let quiet = 0;
  const deadline = process.hrtime.bigint() + 5_000_000_000n;
  while (process.hrtime.bigint() < deadline) {
    await act(async () => {
      await new Promise<void>((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(0);
    });
    const done = inFlight === 0 && !(current?.state === 'VISIBLE' && !current.objectUrl);
    quiet = done ? quiet + 1 : 0;
    if (quiet >= 5) return;
  }
  throw new Error('settle: the viewer did not come to rest');
}

async function tick(): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(TICK_MS); });
  await settle();
}

async function open(
  script: SituationalAssessment[], viewerId = VIEWER, restrictions: RestrictionSet = RESTRICTIONS,
  recordSaConsent: boolean | undefined = undefined, assessor: Assessor = new ScriptedAssessor(script),
): Promise<Run> {
  const key = await generateContentKey();
  const enc = await encryptContent(key, new TextEncoder().encode(SECRET), 'content-pkg', restrictions);
  const pkg: PackageView = {
    id: 'content-pkg', senderId: 'brian@example.com', createdAt: 1_700_000_000_000, contentType: 'text/plain',
    title: 'M11/M14', restrictions, restrictionDigest: 'test', iv: enc.iv, ciphertext: enc.ciphertext,
    revoked: false, viewerTotal: 0,
  };
  const requestKey = vi.fn(() => Promise.resolve('wrapped-key'));
  const sendEvent = vi.fn(() => Promise.resolve());
  const api = { requestKey, sendEvent, reportViewers: vi.fn(() => Promise.resolve()) } as unknown as ViewerApi;
  const states: ViewerState[] = [];
  const decisions: AccessDecision[] = [];
  current = null;
  let permit: PermitResponse | null = null;
  function Viewer(): ReturnType<typeof createElement> {
    const s = useViewerSession(pkg, assessor, viewerId, recordSaConsent, permit, api, () => Promise.resolve(key),
      (d, st) => { decisions.push(d); states.push(st); });
    current = s;
    return createElement('span', null, s.state);
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container as HTMLDivElement); root.render(createElement(Viewer)); });
  await settle();
  return { session: () => current as unknown as ViewerSession, states, decisions, requestKey, sendEvent,
    async answer(value) {
      permit = value;
      await act(async () => {
        current?.send(value.decision === 'DENY' ? { kind: 'PERMIT_DENIED' }
          : { kind: 'PERMIT_GRANTED', removed: value.decision === 'REMOVE' ? value.remove : [] });
        root?.render(createElement(Viewer));
      });
      await settle();
    },
  };
}

/** What the recipient can see right now: the decrypted text, or null when nothing is shown. */
async function shown(run: Run): Promise<string | null> {
  const url = run.session().objectUrl;
  if (!url) return null;
  const blob = blobs.get(url);
  return blob ? readBlob(blob) : null;
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  blobs = new Map(); created = []; revoked = [];
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => {
    const url = `blob:m11/${++n}`; blobs.set(url, b as Blob); created.push(url); return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => { blobs.delete(url); revoked.push(url); });
  resetKeyGate();
  inFlight = 0;
  cryptoDelayMs = 0;
  for (const name of SUBTLE_METHODS) {
    const real = (crypto.subtle[name] as (...a: unknown[]) => Promise<unknown>).bind(crypto.subtle);
    vi.spyOn(crypto.subtle, name).mockImplementation((async (...a: unknown[]) => {
      inFlight++;
      try {
        if (cryptoDelayMs) await new Promise((r) => realSetTimeout(r, cryptoDelayMs));
        return await real(...a);
      } finally {
        inFlight--;
      }
    }) as never);
  }
});

afterEach(async () => {
  if (root) await act(async () => { root?.unmount(); });
  root = null;
  container?.remove();
  container = null;
  resetKeyGate();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('M11: content opens when permitted and conceals when conditions fail', () => {
  it('FR-16, FR-20: with every condition met the real gate decrypts and the recipient sees the content', async () => {
    const run = await open([ok()]);
    expect(run.session().state).toBe('VISIBLE');
    expect(run.decisions.at(-1)?.allow).toBe(true);
    expect(await shown(run)).toBe(SECRET);
  });

  const failures: [string, SituationalAssessment, string][] = [
    ['a second person enters the frame', SECOND_PERSON, 'NUM_VIEWERS'],
    ['the viewer looks away (no face)', NOBODY, 'NUM_VIEWERS'],
    ['the camera is obstructed', ok({ camera: { status: 'obstructed', faces: [], frame: { width: 640, height: 480 }, inferenceMs: 0 } }), 'NUM_VIEWERS'],
    ['camera permission is revoked', CAMERA_DENIED, 'NUM_VIEWERS'],
    ['the camera stops sending frames', CAMERA_STALE, 'NUM_VIEWERS'],
    ['the device leaves the allowed location', AWAY, 'ALLOWED_LOCATION'],
    ['location becomes unavailable', NO_LOCATION, 'ALLOWED_LOCATION'],
    ['a phone appears in front of the screen', PHONE, 'NO_EXT_RECORDING'],
    ['an external display is connected', PROJECTOR, 'NO_EXT_DISPLAY'],
  ];

  for (const [what, failing, unmet] of failures) {
    it(`FR-23, NFR-11: open, then ${what}: content conceals, its URL is revoked, then it reopens when conditions return`, async () => {
      const run = await open([ok(), failing, ok()]);
      expect(await shown(run)).toBe(SECRET);
      const firstUrl = run.session().objectUrl as string;

      await tick();
      expect(HIDDEN).toContain(run.session().state);
      expect(run.session().objectUrl).toBeNull();
      expect(await shown(run)).toBeNull();
      expect(revoked).toContain(firstUrl);
      expect(blobs.has(firstUrl)).toBe(false);
      expect(run.decisions.at(-1)?.allow).toBe(false);
      expect(run.decisions.at(-1)?.unmet).toContain(unmet);

      await tick();
      expect(run.session().state).toBe('VISIBLE');
      expect(await shown(run)).toBe(SECRET);
      expect(run.session().objectUrl).not.toBe(firstUrl);
    });
  }

  it('FR-19, FR-20: a viewer who is not on the allow list never sees the content, even with the room clear', async () => {
    const run = await open([ok(), ok()], 'mallory@example.com');
    await tick();
    expect(run.states.every((s) => s !== 'VISIBLE')).toBe(true);
    expect(created).toEqual([]);
    expect(run.decisions.at(-1)?.unmet).toContain('ALLOW_PEOPLE');
  });

  it('FR-21, contract 2: if the first reading fails, no key is requested and nothing is decrypted', async () => {
    const run = await open([SECOND_PERSON]);
    expect(HIDDEN).toContain(run.session().state);
    expect(run.requestKey).not.toHaveBeenCalled();
    expect(created).toEqual([]);
  });

  it('M11 walk-through: open, second person, back alone, leave location, return, external display', async () => {
    const script = [ok(), SECOND_PERSON, ok(), AWAY, ok(), PROJECTOR];
    const run = await open(script);
    const seen: (string | null)[] = [await shown(run)];
    for (let i = 1; i < script.length; i++) {
      await tick();
      seen.push(await shown(run));
    }
    expect(run.states.map((s) => (s === 'VISIBLE' ? 'shown' : HIDDEN.includes(s) ? 'hidden' : s)))
      .toEqual(['shown', 'hidden', 'shown', 'hidden', 'shown', 'hidden']);
    expect(seen).toEqual([SECRET, null, SECRET, null, SECRET, null]);
    // The walk-through ends hidden, so every URL that was handed out has been revoked.
    expect(created.every((u) => revoked.includes(u))).toBe(true);
    // The key is fetched once per session, not once per reopening (contract 2).
    expect(run.requestKey).toHaveBeenCalledTimes(1);
  });
});

describe('a slow device (WebCrypto takes 30 ms per call)', () => {
  it('FR-16, FR-23: the walk-through still opens, conceals and reopens in order', async () => {
    cryptoDelayMs = 30;
    const script = [ok(), SECOND_PERSON, ok()];
    const run = await open(script);
    const seen: (string | null)[] = [await shown(run)];
    for (let i = 1; i < script.length; i++) {
      await tick();
      seen.push(await shown(run));
    }
    expect(seen).toEqual([SECRET, null, SECRET]);
  });
});

describe('WBS 13.2 single-recipient rehearsal (scripted sensors and transport)', () => {
  it('FR-21, FR-23, FR-24, FR-25: conceal, recover, deny, remove and revoke through the real crypto gate', async () => {
    const alone: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
    const run = await open([ok(), SECOND_PERSON, ok(), CAMERA_STALE, ok(), SECOND_PERSON], VIEWER, alone);
    expect(await shown(run)).toBe(SECRET);
    for (const expected of [null, SECRET, null, SECRET, null]) {
      await tick();
      expect(await shown(run)).toBe(expected);
    }
    expect(run.sendEvent).toHaveBeenCalledWith('content-pkg', expect.objectContaining({
      kind: 'PERMIT_REQUEST', viewerId: VIEWER, unmet: ['NUM_VIEWERS'],
    }));
    await run.answer({ decision: 'DENY' });
    await tick();
    expect(await shown(run)).toBeNull();
    // The current reading still has two faces. Removal changes evaluation, never original AES AAD.
    await run.answer({ decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
    expect(await shown(run)).toBe(SECRET);
    const url = run.session().objectUrl;
    await act(async () => { run.session().send({ kind: 'REVOKED' }); });
    expect(run.session().state).toBe('REVOKED');
    expect(await shown(run)).toBeNull();
    expect(revoked).toContain(url);
    const releases = created.length;
    await run.answer({ decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
    await tick();
    expect(run.session().state).toBe('REVOKED');
    expect(created).toHaveLength(releases);
    expect(created.every(u => revoked.includes(u))).toBe(true);
    expect(run.requestKey).toHaveBeenCalledTimes(1);
  });
});

describe('M14: each of the nine patent restriction types through the real viewer', () => {
  const FRAME = new Uint8Array([0xff, 0xd8, 0xff]);
  const only = (r: RestrictionSet['restrictions'][number]): RestrictionSet => ({ version: 1, restrictions: [r] });
  // [type, restriction, a reading that meets it, a reading that fails it, viewer, RECORD_SA consent]
  const cases: [string, RestrictionSet, SituationalAssessment, SituationalAssessment, string, boolean | undefined][] = [
    ['NUM_VIEWERS', only({ type: 'NUM_VIEWERS', max: 1 }), ok(), SECOND_PERSON, VIEWER, undefined],
    ['MAX_VIEWERS', only({ type: 'MAX_VIEWERS', max: 1 }), ok(), SECOND_PERSON, VIEWER, undefined],
    ['ALLOW_PEOPLE', only({ type: 'ALLOW_PEOPLE', people: [VIEWER] }), ok(), SECOND_PERSON, VIEWER, undefined],
    ['DENY_PEOPLE', only({ type: 'DENY_PEOPLE', people: ['mallory@example.com'] }), ok(), SECOND_PERSON, VIEWER, undefined],
    ['ALLOWED_LOCATION', only({ type: 'ALLOWED_LOCATION', ...HOME, radiusM: 100 }), ok(), AWAY, VIEWER, undefined],
    ['NO_EXT_RECORDING', only({ type: 'NO_EXT_RECORDING' }), ok(), PHONE, VIEWER, undefined],
    ['NO_EXT_DISPLAY', only({ type: 'NO_EXT_DISPLAY' }), ok(), PROJECTOR, VIEWER, undefined],
    // The scripted reading always carries a frame. The block at the end of this file checks the live
    // path, where SS2 keeps a frame only when the viewer asks for one (keepFrame).
    ['RECORD_SA', only({ type: 'RECORD_SA' }), ok({ frameJpeg: FRAME }), CAMERA_DENIED, VIEWER, true],
  ];

  for (const [type, set, meets, fails, viewer, consent] of cases) {
    it(`${type}: shown while it is met, hidden as soon as it fails`, async () => {
      const run = await open([meets, fails], viewer, set, consent);
      expect(await shown(run)).toBe(SECRET);
      await tick();
      expect(HIDDEN).toContain(run.session().state);
      expect(await shown(run)).toBeNull();
      expect(run.decisions.at(-1)?.unmet).toEqual([type]);
    });
  }

  it('DENY_PEOPLE: a denied account never sees the content', async () => {
    const run = await open([ok()], 'mallory@example.com', only({ type: 'DENY_PEOPLE', people: ['mallory@example.com'] }));
    expect(HIDDEN).toContain(run.session().state);
    expect(created).toEqual([]);
  });

  it('RECORD_SA: refusing the recording consent keeps the content hidden', async () => {
    const run = await open([ok({ frameJpeg: FRAME })], VIEWER, only({ type: 'RECORD_SA' }), false);
    expect(HIDDEN).toContain(run.session().state);
    expect(created).toEqual([]);
  });

  it('VIEW_TOGETHER: not implemented in this release (needs face recognition), so the content is never shown', async () => {
    const run = await open([ok(), ok({}, 2)], VIEWER, only({ type: 'VIEW_TOGETHER', people: [VIEWER, 'alice@example.com'] }));
    await tick();
    expect(run.states.every((s) => s !== 'VISIBLE')).toBe(true);
    expect(created).toEqual([]);
    expect(run.decisions.at(-1)?.verdicts[0]).toMatchObject({ type: 'VIEW_TOGETHER', status: 'UNSATISFIED', reason: 'NOT_IMPLEMENTED' });
  });
});

/*
 * M4 follow-up (2026-11-15): the RECORD_SA finding from 2026-11-08, re-checked on main after PR #17.
 * The real SS2 (`ss2/browserAssessor.ts`) captures a frame only when the request sets keepFrame. This
 * assessor behaves the same way, so a package under RECORD_SA can open only if the viewer asks for the
 * frame. Before PR #17 the viewer always asked keepFrame: false and these packages never opened.
 */
class FrameOnRequestAssessor implements Assessor {
  readonly requests: AssessmentRequest[] = [];
  private index = 0;
  constructor(private readonly script: SituationalAssessment[]) {}
  assess(req: AssessmentRequest): Promise<SituationalAssessment> {
    this.requests.push(req);
    const item = this.script[Math.min(this.index, this.script.length - 1)] as SituationalAssessment;
    this.index += 1;
    if (req.keepFrame) return Promise.resolve(item);
    const { frameJpeg: _dropped, ...withoutFrame } = item;
    return Promise.resolve(withoutFrame);
  }
  stop(): Promise<void> { return Promise.resolve(); }
}

describe('M4 follow-up: RECORD_SA with an assessor that keeps a frame only when asked, like the real SS2', () => {
  const FRAME = new Uint8Array([0xff, 0xd8, 0xff]);
  const RECORD_SA: RestrictionSet = { version: 1, restrictions: [{ type: 'RECORD_SA' }] };

  it('FR-05, FR-20, claim 11: with consent the viewer asks for a frame and the content opens', async () => {
    const assessor = new FrameOnRequestAssessor([ok({ frameJpeg: FRAME })]);
    const run = await open([ok()], VIEWER, RECORD_SA, true, assessor);
    expect(assessor.requests.length).toBeGreaterThan(0);
    expect(assessor.requests.every((r) => r.keepFrame)).toBe(true);
    expect(await shown(run)).toBe(SECRET);
  });

  it('FR-23, NFR-21: with consent but no frame (camera denied), it stays hidden and only RECORD_SA is unmet', async () => {
    const assessor = new FrameOnRequestAssessor([ok({ frameJpeg: FRAME }), CAMERA_DENIED]);
    const run = await open([ok()], VIEWER, RECORD_SA, true, assessor);
    expect(await shown(run)).toBe(SECRET);
    await tick();
    expect(HIDDEN).toContain(run.session().state);
    expect(await shown(run)).toBeNull();
    expect(run.decisions.at(-1)?.unmet).toEqual(['RECORD_SA']);
  });

  it('FR-06, NFR-24: consent refused means no frame is ever asked for and nothing opens', async () => {
    const assessor = new FrameOnRequestAssessor([ok({ frameJpeg: FRAME })]);
    const run = await open([ok()], VIEWER, RECORD_SA, false, assessor);
    expect(assessor.requests.every((r) => !r.keepFrame)).toBe(true);
    expect(HIDDEN).toContain(run.session().state);
    expect(created).toEqual([]);
  });

  it('NFR-24: a package without RECORD_SA never asks for a frame, even with consent, and still opens', async () => {
    const assessor = new FrameOnRequestAssessor([ok({ frameJpeg: FRAME })]);
    const run = await open([ok()], VIEWER, RESTRICTIONS, true, assessor);
    expect(assessor.requests.every((r) => !r.keepFrame)).toBe(true);
    expect(await shown(run)).toBe(SECRET);
  });
});
