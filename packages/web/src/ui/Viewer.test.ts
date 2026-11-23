import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  ScriptedAssessor, assessmentWithFaces,
  type AccessDecision, type Assessor, type PackageView, type RestrictionSet, type RestrictionType, type VerdictReason,
} from '@guarded-view/core';
import { createFakeServer, type FakeServer } from '../api.fake.ts';
import { ApiError } from '../api.http.ts';
import { unwrapContentKey } from '../ss1/unwrap.ts';
import { linkIdentities } from './identityLinker.ts';
import { bindPackage } from './packageBinder.ts';
import { Viewer, overlayLines, refusalFor, type ViewerClient } from './Viewer.tsx';

/*
 * The protected viewer (WBS 14.1) with the real pieces end to end: packages sealed by the Package
 * Binder for real RSA keys, SS3's viewer session and SecureRenderer, and SS1's real key gate and
 * unwrap. Only the camera is scripted (core's ScriptedAssessor). Proves the key is fetched only
 * after an allowing decision, refusals in plain words, and withdrawal concealing at once.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
const PHOTO = 'image/png';
let server: FakeServer;
let container: HTMLDivElement;
let root: Root;
let closed: number;
// A fresh key per render, so each open() mounts a new viewer, as the app does per package.
let renders = 0;
let realUrls: { create: typeof URL.createObjectURL; revoke: typeof URL.revokeObjectURL };

beforeEach(() => {
  server = createFakeServer(['amaurys', 'brian', 'fergie']);
  closed = 0;
  // The real gate hands the renderer an object URL. Under Vitest, URL is Node's, which refuses the
  // test DOM's Blob, so stand in for it (as localKeyGate.test.ts does) and restore it afterwards.
  realUrls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  let n = 0;
  URL.createObjectURL = () => `blob:test/${++n}`;
  URL.revokeObjectURL = () => {};
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  URL.createObjectURL = realUrls.create;
  URL.revokeObjectURL = realUrls.revoke;
});

/** Seals `bytes` from `sender` to `to` with the real linker and binder, and sends it. */
async function sendFrom(sender: string, to: string[], set: RestrictionSet = ALONE, contentType = PHOTO): Promise<string> {
  const api = server.as(sender);
  const link = await linkIdentities(await api.users(), to, set);
  if (!link.ok) throw new Error(link.problems.join('; '));
  const pkg = await bindPackage({ senderId: sender, title: 'Beach', contentType, plaintext: new Uint8Array([1, 2, 3]), restrictions: set, recipients: link.recipients });
  await api.send(pkg);
  return pkg.id;
}

/** `me`'s client, logging the key requests and events it makes so their order can be checked. */
function client(me: string, log: string[] = []): ViewerClient {
  const api = server.as(me);
  return {
    getPackage: (id) => api.getPackage(id),
    requestKey: (id) => { log.push('key'); return api.requestKey(id); },
    sendEvent: (id, e) => { log.push(e.kind); return api.sendEvent(id, e); },
    reportViewers: (id, n) => api.reportViewers(id, n),
    connect: (f) => api.connect(f),
  };
}

/** Renders the viewer for `me` on package `id`; the camera plays `faces`, one count per check. */
async function open(me: string, id: string, faces: number[], api: ViewerClient = client(me), start?: () => Promise<Assessor>): Promise<void> {
  const startAssessor = start ?? (async () => new ScriptedAssessor(faces.map((n) => assessmentWithFaces(n))));
  const unwrap = async (wrapped: string) => unwrapContentKey(wrapped, await server.privateKey(me));
  await act(async () => {
    root.render(createElement(Viewer, { key: ++renders, api, packageId: id, self: me, unwrap, startAssessor, onClose: () => { closed += 1; } }));
  });
}

/** Waits, letting React update, until `check` passes. Keys, unwrap and decrypt are asynchronous. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !check(); i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  if (!check()) throw new Error(`timed out; screen shows: ${container.textContent}`);
}

function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found;
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
}

const text = () => container.textContent ?? '';
const shownImage = () => container.querySelector('.gv-secure img');

describe('protected viewer (WBS 14.1)', () => {
  it('FR-06, NFR-05: nothing starts before the recipient reads the explanation and agrees', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    const log: string[] = [];
    let started = 0;
    await open('brian', id, [1], client('brian', log), async () => { started += 1; return new ScriptedAssessor([assessmentWithFaces(1)]); });
    await until(() => text().includes('your camera checks your surroundings'));
    expect(started).toBe(0);
    expect(log).toEqual([]);
    await click(button('Not now'));
    expect(closed).toBe(1);
  });

  it('FR-16, FR-20: one viewer in view: the key is fetched only after the allowing decision, then the photo shows', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    const log: string[] = [];
    await open('brian', id, [1], client('brian', log));
    await click(button('Start camera'));
    await until(() => shownImage() !== null);
    expect(log[0]).toBe('key');
    expect(log.filter((k) => k !== 'DISPLAYED')).toEqual(['key']);
    expect(shownImage()!.getAttribute('src')?.startsWith('blob:')).toBe(true);
    expect(text()).toContain('Checking your surroundings');
  });

  it('FR-23, claim 1 step 4: a second face conceals, says why, and asks the sender on its own', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    const log: string[] = [];
    await open('brian', id, [2], client('brian', log));
    await click(button('Start camera'));
    await until(() => text().includes('We asked the sender to unlock this.'));
    expect(text()).toContain('Someone else can see the screen.');
    expect(shownImage()).toBeNull();
    // No key was ever requested: no allowing decision happened.
    expect(log).toEqual(['REFUSED', 'PERMIT_REQUEST']);
    // There is no "ask" button: the request went automatically.
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Close']);
  });

  it('FR-24: withdrawing while the photo is on screen conceals it at once', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    await open('brian', id, [1]);
    await click(button('Start camera'));
    await until(() => shownImage() !== null);
    await act(async () => {
      await server.as('amaurys').revoke(id);
    });
    expect(shownImage()).toBeNull();
    expect(text()).toContain('The sender withdrew this.');
  });

  it('FR-01, NFR-19: someone it was not sent to, and a withdrawn package, are refused before any camera use', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    await open('fergie', id, [1]);
    await until(() => text().includes('This was not sent to you.'));
    expect(text().includes('Start camera')).toBe(false);

    await server.as('amaurys').revoke(id);
    await open('brian', id, [1]);
    await until(() => text().includes('The sender withdrew this.'));
    expect(text().includes('Start camera')).toBe(false);
  });

  it('closing conceals and leaves; a camera that cannot start says so', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    await open('brian', id, [1]);
    await click(button('Start camera'));
    await until(() => shownImage() !== null);
    await click(button('Close'));
    expect(closed).toBe(1);
    expect(shownImage()).toBeNull();

    await open('brian', id, [1], client('brian'), async () => { throw new DOMException('denied', 'NotAllowedError'); });
    await click(button('Start camera'));
    await until(() => text().includes('Camera permission is needed to check your surroundings.'));
  });

  it('the consent step names the extra checks, and under RECORD_SA must be answered first', async () => {
    const set: RestrictionSet = { version: 1, restrictions: [{ type: 'NO_EXT_RECORDING' }, { type: 'RECORD_SA' }] };
    const id = await sendFrom('amaurys', ['brian'], set);
    await open('brian', id, [1]);
    await until(() => text().includes('no other phone is in view'));
    expect(button('Start camera').disabled).toBe(true);
    const no = container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!;
    await click(no);
    expect(button('Start camera').disabled).toBe(false);
  });

  it('NFR-05, FR-25: before the camera starts, the recipient is told what an unlock request tells the sender', async () => {
    // Without a location rule: the rule not met and the number of people, nothing about where they are.
    const plain = await sendFrom('amaurys', ['brian']);
    await open('brian', plain, [1]);
    await until(() => text().includes('how many people the camera saw'));
    expect(text().includes('where you are')).toBe(false);
    // With one, the recipient is also told their location goes to the sender.
    const placed = await sendFrom('amaurys', ['brian'], { version: 1, restrictions: [{ type: 'ALLOWED_LOCATION', lat: 26.37, lon: -80.1, radiusM: 100 }] });
    await open('brian', placed, [1]);
    await until(() => text().includes('how many people the camera saw, and where you are'));
  });

  it('WBS 12.4: an unlock the sender gave while the recipient was away applies when they next open it', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    // The sender removes "one viewer at a time" while brian has nothing open.
    await server.as('amaurys').respondPermit(id, 'brian', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
    const log: string[] = [];
    // Two faces would conceal under the original set; the stored answer lifts that restriction.
    await open('brian', id, [2], client('brian', log));
    await click(button('Start camera'));
    await until(() => shownImage() !== null);
    expect(log[0]).toBe('key');
    expect(log.filter((k) => k !== 'DISPLAYED')).toEqual(['key']);
  });

  it('WBS 12.4: a stored "keep locked" answer changes nothing, and the photo stays hidden', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    await server.as('amaurys').respondPermit(id, 'brian', { decision: 'DENY' });
    await open('brian', id, [2]);
    await click(button('Start camera'));
    await until(() => text().includes('We asked the sender to unlock this.'));
    expect(shownImage()).toBeNull();
  });

  it('FR-21, FR-16: content the renderer cannot show says so, requests no key, decrypts nothing and reports nothing displayed', async () => {
    const id = await sendFrom('amaurys', ['brian'], ALONE, 'text/plain');
    const log: string[] = [];
    let started = 0;
    await open('brian', id, [1], client('brian', log), async () => { started += 1; return new ScriptedAssessor([assessmentWithFaces(1)]); });
    await until(() => text().includes('This kind of content cannot be shown in this app yet'));
    expect(container.querySelector('.gv-secure')?.getAttribute('data-state')).toBe('CONCEALED');
    expect(shownImage()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(log).toEqual([]);
    expect(started).toBe(0);
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Close']);
    // Nothing was sent to the sender either: no DISPLAYED, no refusal.
    const audit = await server.as('amaurys').audit();
    expect(audit.filter((r) => r.kind === 'DISPLAYED' || r.kind === 'KEY_RELEASED')).toEqual([]);
  });

  it('FR-22, NFR-22: under NO_EXT_DISPLAY the Start button itself asks for the screen list, and a refusal is said in plain words', async () => {
    const set: RestrictionSet = { version: 1, restrictions: [{ type: 'NO_EXT_DISPLAY' }] };
    const id = await sendFrom('amaurys', ['brian'], set);
    const w = window as unknown as { getScreenDetails?: () => Promise<unknown> };
    let asked = 0;
    w.getScreenDetails = async () => { asked += 1; throw new DOMException('no', 'NotAllowedError'); };
    try {
      await open('brian', id, [1]);
      await until(() => text().includes('no second screen or projector'));
      expect(asked).toBe(0);
      await click(button('Start camera'));
      expect(asked).toBe(1);
      await until(() => text().includes('did not share the list of screens'));
      expect(shownImage()).toBeNull();
    } finally {
      delete w.getScreenDetails;
    }
  });

  it('NFR-22: an answer missed while the push channel was down is read again on reconnect, and never applied before', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    let setUp: (up: boolean) => void = () => {};
    const base = client('brian');
    const flaky: ViewerClient = {
      ...base,
      connect: (f, status) => {
        let up = true;
        const stop = base.connect((m) => { if (up) f(m); }, status);
        setUp = (v) => { up = v; status?.(v); };
        return stop;
      },
    };
    await open('brian', id, [2], flaky);
    await click(button('Start camera'));
    await until(() => text().includes('We asked the sender to unlock this.'));

    await act(async () => { setUp(false); });
    await act(async () => { await server.as('amaurys').respondPermit(id, 'brian', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] }); });
    await until(() => text().includes('Reconnecting to the server'));
    expect(shownImage()).toBeNull();

    await act(async () => { setUp(true); });
    await until(() => shownImage() !== null);
  });

  it('FR-24, NFR-22: while the push link is down what is open stays under the local checks, the screen says so, and a withdrawal lands when the link returns', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    let setUp: (up: boolean) => void = () => {};
    const base = client('brian');
    const flaky: ViewerClient = {
      ...base,
      connect: (f, status) => {
        let up = true;
        const stop = base.connect((m) => { if (up) f(m); }, status);
        setUp = (v) => { up = v; status?.(v); };
        return stop;
      },
    };
    await open('brian', id, [1], flaky);
    await click(button('Start camera'));
    await until(() => shownImage() !== null);

    await act(async () => { setUp(false); });
    await until(() => text().includes('Reconnecting to the server'));
    expect(text()).toContain('keeps being checked on this device');
    expect(text()).toContain('only takes effect once the connection is back');
    expect(text()).not.toContain('nothing is shown until it arrives');
    // The device cannot hear a withdrawal now, so the photo is still under its own checks.
    await act(async () => { await server.as('amaurys').revoke(id); });
    expect(shownImage()).not.toBeNull();

    await act(async () => { setUp(true); });
    await until(() => shownImage() === null);
    expect(text()).toContain('The sender withdrew this.');
  });

  it('FR-25, patent 750: the sender’s later answers build on earlier ones on the device, so a removal does not bring back what the sender relaxed', async () => {
    const set: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 3 }] };
    const id = await sendFrom('amaurys', ['brian'], set);
    let assessments = 0;
    const faces = new ScriptedAssessor([assessmentWithFaces(2)]);
    const counting: Assessor = { assess: (req) => { assessments += 1; return faces.assess(req); }, stop: () => faces.stop() };
    await open('brian', id, [2], client('brian'), async () => counting);
    await click(button('Start camera'));
    await until(() => shownImage() !== null);

    // The sender tightens to one viewer plus the no-second-screen rule: two faces conceal.
    const tight: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'NO_EXT_DISPLAY' }] };
    await act(async () => { await server.as('amaurys').respondPermit(id, 'brian', { decision: 'REPLACE', restrictions: tight }); });
    await until(() => shownImage() === null);
    // Then removes only the display rule. Max 1 stays, so two faces stay concealed.
    const seen = assessments;
    await act(async () => { await server.as('amaurys').respondPermit(id, 'brian', { decision: 'REMOVE', remove: ['NO_EXT_DISPLAY'] }); });
    await until(() => assessments > seen);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(shownImage()).toBeNull();
    expect(text()).toContain('Someone else can see the screen.');
    // A reopen from the stored permit holds the same line.
    expect((await server.as('brian').getPackage(id)).permit).toEqual({ decision: 'REPLACE', restrictions: { version: 1, restrictions: [tight.restrictions[0]] } });
  });

  it('FR-25: an older stored permit read on reconnect never lands over a newer one pushed meanwhile', async () => {
    const set: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
    const id = await sendFrom('amaurys', ['brian'], set);
    const base = client('brian');
    let setUp: (up: boolean) => void = () => {};
    let push: (m: Parameters<Parameters<ViewerClient['connect']>[0]>[0]) => void = () => {};
    const late: Array<() => void> = [];
    let reads = 0;
    const racing: ViewerClient = {
      ...base,
      // The read a reconnect starts (the second) answers late, from the server as it was when asked.
      getPackage: async (pid) => {
        const view = await base.getPackage(pid);
        if (++reads !== 2) return view;
        return new Promise((resolve) => { late.push(() => resolve(view)); });
      },
      connect: (f, status) => {
        push = f;
        const stop = base.connect(() => {}, status);
        setUp = (v) => status?.(v);
        return stop;
      },
    };
    await open('brian', id, [2], racing);
    await click(button('Start camera'));
    await until(() => text().includes('We asked the sender to unlock this.'));

    // The sender answers once while the device is not listening (stored: REPLACE max 1, answer 1); the
    // device comes back and starts a re-read that will answer late.
    await act(async () => { await server.as('amaurys').respondPermit(id, 'brian', { decision: 'REPLACE', restrictions: set }); });
    await act(async () => { setUp(false); });
    await act(async () => { setUp(true); });
    await until(() => late.length === 1);
    // While that read is out the sender's next answer (2) arrives by push. The device missed answer 1, so it
    // reads again and adopts the permit as of answer 2: nothing left to hold it back.
    await act(async () => { await server.as('amaurys').respondPermit(id, 'brian', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] }); });
    await act(async () => { push({ channel: 'recipient', packageId: id, permit: { decision: 'REMOVE', remove: ['NUM_VIEWERS'] }, seq: 2 }); });
    await until(() => shownImage() !== null);
    // The held read now returns the permit as of answer 1 (max 1): it must not be applied over answer 2.
    await act(async () => { late[0]!(); });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(shownImage()).not.toBeNull();
  });

  it('invariant 4: when the sender adds RECORD_SA the recipient is asked first, nothing is shown until they answer, and a refusal reads as theirs', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    const withFrame: Assessor = {
      assess: async (req) => ({ ...assessmentWithFaces(1), ...(req.keepFrame ? { frameJpeg: new Uint8Array([0xff, 0xd8, 0xff, 1]) } : {}) }),
      stop: async () => {},
    };
    await open('brian', id, [1], client('brian'), async () => withFrame);
    await click(button('Start camera'));
    await until(() => shownImage() !== null);

    const added: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'RECORD_SA' }] };
    await act(async () => { await server.as('amaurys').respondPermit(id, 'brian', { decision: 'REPLACE', restrictions: added }); });
    await until(() => text().includes('Allow that?'));
    expect(shownImage()).toBeNull();
    expect(text()).not.toContain('You declined');
    // The sender is not asked to lift a rule the recipient has not been asked about.
    expect((await server.as('amaurys').audit()).filter((r) => r.kind === 'REFUSED' || r.kind === 'PERMIT_REQUEST')).toEqual([]);

    await click(button('Yes'));
    await until(() => shownImage() !== null);
    expect(text()).not.toContain('Allow that?');
  });

  it('invariant 4: declining the question the sender’s new RECORD_SA raises keeps the content hidden and says the recipient declined', async () => {
    const id = await sendFrom('amaurys', ['brian']);
    await open('brian', id, [1]);
    await click(button('Start camera'));
    await until(() => shownImage() !== null);
    const added: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'RECORD_SA' }] };
    await act(async () => { await server.as('amaurys').respondPermit(id, 'brian', { decision: 'REPLACE', restrictions: added }); });
    await until(() => text().includes('Allow that?'));
    await click(button('No'));
    await until(() => text().includes('You declined to let the sender see your surroundings.'));
    expect(shownImage()).toBeNull();
  });

  it('FR-01, NFR-19: every reason the engine can give is shown in its own plain sentence', () => {
    // One restriction of each authorable kind, so each reason has the restriction it belongs to.
    const set: RestrictionSet = { version: 1, restrictions: [
      { type: 'NUM_VIEWERS', max: 1 }, { type: 'MAX_VIEWERS', max: 3 }, { type: 'ALLOW_PEOPLE', people: ['brian'] },
      { type: 'DENY_PEOPLE', people: ['fergie'] }, { type: 'VIEW_TOGETHER', people: ['brian'] },
      { type: 'ALLOWED_LOCATION', lat: 26.37, lon: -80.1, radiusM: 100 }, { type: 'NO_EXT_RECORDING' },
      { type: 'NO_EXT_DISPLAY' }, { type: 'RECORD_SA' },
    ] };
    const view = { id: 'p', restrictions: set } as PackageView;
    // Every VerdictReason in core/src/decision.ts except OK, with a restriction that can produce it.
    const reasons: Array<[RestrictionType, VerdictReason]> = [
      ['NUM_VIEWERS', 'CAMERA_DENIED'], ['NUM_VIEWERS', 'CAMERA_UNAVAILABLE'], ['NUM_VIEWERS', 'NO_FACE'],
      ['NUM_VIEWERS', 'TOO_MANY_FACES'], ['MAX_VIEWERS', 'VIEWER_LIMIT_REACHED'], ['ALLOW_PEOPLE', 'NOT_ALLOWED_PERSON'],
      ['DENY_PEOPLE', 'DENIED_PERSON'], ['ALLOWED_LOCATION', 'LOCATION_DENIED'], ['ALLOWED_LOCATION', 'LOCATION_UNAVAILABLE'],
      ['ALLOWED_LOCATION', 'WRONG_LOCATION'], ['NO_EXT_RECORDING', 'RECORDING_DEVICE'],
      ['NO_EXT_RECORDING', 'RECORDING_CHECK_UNAVAILABLE'], ['NO_EXT_DISPLAY', 'EXTERNAL_DISPLAY'],
      ['NO_EXT_DISPLAY', 'DISPLAY_UNKNOWN'], ['RECORD_SA', 'CONSENT_REFUSED'], ['VIEW_TOGETHER', 'NOT_IMPLEMENTED'],
      ['ALLOWED_LOCATION', 'OFFLINE'],
    ];
    const shown = reasons.map(([type, reason]) => {
      const decision: AccessDecision = { at: 0, allow: false, unmet: [type], latencyMs: 1, verdicts: [{ type, status: 'UNKNOWN', reason }] };
      const lines = overlayLines(view, null, 'CONCEALED', decision, true, null);
      expect(lines).toHaveLength(1);
      const line = lines[0]!;
      // A specific sentence, not the catch-all, and nothing a non-technical reader would not know.
      expect(line === 'This cannot be shown right now.').toBe(false);
      expect(/[A-Z]{2,}_|UNKNOWN|UNSATISFIED|verdict|null|undefined/.test(line)).toBe(false);
      expect(line.endsWith('.')).toBe(true);
      return line;
    });
    // Seventeen reasons, seventeen different sentences.
    expect(new Set(shown).size).toBe(reasons.length);
  });

  it('overlay wording: one line per unmet restriction, and the offline case', () => {
    const view = { id: 'p', restrictions: ALONE } as PackageView;
    const refused: AccessDecision = { at: 0, allow: false, unmet: ['NUM_VIEWERS'], latencyMs: 1, verdicts: [{ type: 'NUM_VIEWERS', status: 'UNSATISFIED', reason: 'TOO_MANY_FACES' }] };
    expect(overlayLines(view, null, 'CONCEALED', refused, true, null)).toEqual(['Someone else can see the screen.']);
    expect(overlayLines(view, null, 'CONCEALED', refused, false, null)).toEqual(['Someone else can see the screen.', 'A connection is needed to ask the sender.']);
    expect(overlayLines(view, null, 'CONCEALED', null, true, null)).toEqual(['Checking your surroundings…']);
    // Allowed but concealed means opening failed (doubt conceals); it must not keep saying "Opening…".
    const allowed: AccessDecision = { at: 0, allow: true, unmet: [], latencyMs: 1, verdicts: [{ type: 'NUM_VIEWERS', status: 'SATISFIED', reason: 'OK' }] };
    expect(overlayLines(view, null, 'VISIBLE', allowed, true, null)).toEqual(['Opening…']);
    expect(overlayLines(view, null, 'CONCEALED', allowed, true, null)).toEqual(['This could not be opened safely, so it stays hidden. Trying again…']);
    expect(overlayLines(view, null, 'REVOKED', refused, true, null)).toEqual(['The sender withdrew this.']);
    expect(overlayLines(view, null, 'AWAITING_SOURCE_PERMIT', refused, false, null)).toEqual(['Someone else can see the screen.', 'We asked the sender to unlock this.']);
    expect(refusalFor(new ApiError(404, 'x'))).toBe('This was not sent to you.');
    expect(refusalFor(new Error('offline'))).toBe('This could not be opened. Check the connection and try again.');
  });
});
