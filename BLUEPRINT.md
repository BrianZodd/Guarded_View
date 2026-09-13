# BLUEPRINT — Guarded View, the staged build

⏳ TEMPORARY — DELETE WHEN: Stage 10 ships → milestone results to ROADMAP.md and TEST-RECORD.md,
architecture essence to CLAUDE.md, any stage detail worth keeping to ARCHIVE.md.

BIG-PROJECT blueprint. Written 2026-09-06 against the repository as it exists after the scaffold
commit. Every path and symbol below was opened or written in this planning pass. Stages 0 and 1 are
done and kept here so the executor of any later stage can read the vocabulary. Stage 2 is done
(2026-09-06); Stage 4's code is in, its phone verification is not.

**Patent conformance pass, 2026-09-13.** Every stage below was re-read against US 11,055,437 B2 (claims
1–24, col. 5–8, Figs. 4 and 7A–7C) and brought into line; DECISIONS.md 2026-09-13 has the why.
Restriction (2) is a persisted running total, (7) is enforced by object detection, (8) needs one
built-in screen, the device holds no content key before the first allowing decision (col. 4
ll. 19–22), and 726/728 fire automatically on every new refusal (claim 1 step 4). Where the text below
and the landed core code disagree, the code in `packages/core/src/` wins.

**Goal.** A working Guarded View that demonstrates the patented method end to end on two physical
devices by Fri 13 Nov 2026 (M4), with every SRS requirement recorded by Fri 27 Nov 2026 (M5).

**Approach.** Platform-free logic in `packages/core` (restriction model, crypto helpers, evaluation
engine, state machine), a React client in `packages/web` split into `ss1/ ss2/ ss3/ ui/` folders so
each owner has a lane, and a small Node server. Each stage ends in something one person can run and a
reviewer can say yes or no to. Foundation stages give every line; later stages give exact contracts
and every load-bearing algorithm, and the executor writes the surrounding glue in the same style.

**Global constraints, inherited by every stage.**
- Node ≥ 24, TypeScript 7 with `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`,
  `verbatimModuleSyntax`. `packages/core` and `packages/server` also have `erasableSyntaxOnly`: no
  `enum`, no `namespace`, no constructor parameter properties. Relative imports carry `.ts`.
- `packages/core` uses `lib: ["es2024", "webworker"]`. It must never import from `react`, `vite`,
  `node:*`, or touch `document`/`window`. Vitest runs it under Node; anything DOM-only fails there.
- Restriction identifiers and `canonicalize()` output are frozen (CLAUDE.md invariant 7).
- Every commit message ends with the FR/NFR ids it serves. Every test that proves a requirement names
  it in the test title.
- Fail closed. Any code path that cannot decide returns `UNKNOWN`, never `SATISFIED`.
- No `console.log` of plaintext, keys, or frames. Ever. Not even behind a flag.

**Owners.** Stage 3 Christopher · Stage 4 Fergie · Stage 5 Brian · Stage 6 Amaurys · Stage 7
Christopher (broker) with Brian (server shell) · Stages 8–10 Brian coordinating, everyone
contributing. WBS lines from the proposal are named in each stage for the Planner and the weekly
report.

**Non-goals.** Face recognition (so `VIEW_TOGETHER` stays deferred and identity is by account). Second
device per account. Offline operation. Audio. The patent's optional embodiments the claims do not
need: server-side evaluation (Fig. 6), social-network friend lists (claim 3), noise-level checks.

**The patent is the spec of record (NFR-04).** Every restriction type is evaluated the way col. 5–8
and claims 4–11 describe, within what a browser can sense; where a sensor cannot answer, the verdict
is UNKNOWN and the source can still remove the restriction (claim 1 step 5(ii)). Nothing is advisory.

---

## Stage R — measurement and research (Fergie, Brian; WBS 1.2.2, 1.2.3, 5.1)

Answers the questions the design left open. Refines constants in later stages; gates nothing in
Stages 2–3. Findings go to `RESEARCH-notes.md` at the repo root with the same ⏳ header.

**Questions and which stage each refines**
1. Detector latency on the weakest phone the team owns: median and p95 for one `detectForVideo` pass
   at 640×480 and at 320×240, GPU delegate and CPU delegate. Refines `FRAME_WIDTH` in Stage 4 and the
   tick interval in Stage 5 (NFR-01, NFR-02).
2. Battery: percent drop over 60 minutes of the Stage 4 demo page running the tick loop, screen on,
   Android battery stats. Refines the tick interval (NFR-03). If over 10%, try 3000 ms and 320×240.
3. `screen.isExtended` and `getScreenDetails()` (with `isInternal` per screen) on each team phone and
   laptop browser, with the lid open, with an extended monitor, with a mirrored monitor, and with the
   lid closed on an external monitor. Record what each reports. Refines Stage 4's `display.ts` and the
   ROADMAP open item (claim 10).
4. Face score distribution: with one person at 40–70 cm, and with a second person at the frame edge,
   record `detections[i].categories[0].score`. Refines `faceScoreThreshold` (default 0.5) in Stage 5
   (NFR-07, NFR-08).
5. Zero-face frequency: how often a single seated viewer produces 0 detections in 100 ticks. Refines
   the zero-face rule (UNKNOWN → conceal; col. 8 ll. 5–16 counts people "attempting to view", and an
   empty frame is not one). If above 5%, add a one-tick grace in Stage 5.
6. Recording-device detection (claim 9): EfficientDet-Lite0 latency per pass on the weakest phone,
   battery with both detectors running, and the `cell phone` score for a phone held 1–2 m behind the
   viewer, lying on a desk, and absent (20 frames each). Confirm the model's label string is exactly
   `cell phone`. Refines `RECORDING_DEVICE_LABELS` and `objectScoreThreshold` (default 0.5) (NFR-01,
   NFR-03, NFR-07, NFR-08).
7. Running viewer total (restriction (2)): over 100 ticks of one seated viewer, how often the
   confident face count rises spuriously (1 → 2 → 1 flicker). Each rise adds a viewer. If it happens,
   raise `faceScoreThreshold` for the tally or require two consecutive ticks before counting.

**How.** Stage 4's `AssessorDemo` screen prints the numbers; Fergie records them in a table with the
device model, Chrome version and date. Evidence-shaped questions (none open right now) would go to a
`nova-research` run instead.

**Verification.** `RESEARCH-notes.md` has a filled table for questions 1–7 with device names and dates.

---

## Stage 0 — repository, tooling, HTTPS, CI (done 2026-09-06; WBS 5.2)

Files created: `package.json` (workspaces, scripts `dev certs models typecheck test build check
check-links`), `tsconfig.base.json`, `.gitignore`, `.node-version`, `.editorconfig`,
`.gitattributes`, `.github/workflows/ci.yml`, `scripts/dev.mjs`, `scripts/dev-certs.mjs`,
`scripts/fetch-models.mjs`, `packages/web/{package.json,tsconfig.json,vite.config.ts,index.html,
public/manifest.webmanifest,src/main.tsx,src/App.tsx,src/styles.css}`, `packages/server/{package.json,
tsconfig.json,src/index.ts,src/db.ts,src/db.test.ts}`, the six docs, `TEST-RECORD.md`.

Verified: `npm run check` green; `node packages/server/src/index.ts` answers `/api/health`; Vite over
HTTPS on `https://10.0.0.191:5173` with SAN covering localhost and both LAN IPs.

Still manual for each developer: `mkcert -install` on the laptop; `rootCA.pem` on the phone.

---

## Stage 1 — restriction data model and canonical form (done 2026-09-06; WBS 1.3.1)

Files: `packages/core/src/restrictions.ts`, `canonical.ts`, `describe.ts`, tests
`restrictions.test.ts`, `canonical.test.ts` (16 tests green).

Interfaces later stages rely on:
```ts
RESTRICTION_TYPES: readonly ['NUM_VIEWERS','MAX_VIEWERS','ALLOW_PEOPLE','DENY_PEOPLE','VIEW_TOGETHER',
                             'ALLOWED_LOCATION','NO_EXT_RECORDING','NO_EXT_DISPLAY','RECORD_SA']
type Restriction = NumViewers | MaxViewers | AllowPeople | DenyPeople | ViewTogether
                 | AllowedLocation | NoExtRecording | NoExtDisplay | RecordSa
interface RestrictionSet { version: 1; restrictions: Restriction[] }
parseRestrictionSet(input: unknown): RestrictionSet          // throws RestrictionValidationError
hasRestriction(set, type): Extract<Restriction,{type}> | undefined
canonicalize(set: RestrictionSet): string                      // frozen wire form
restrictionDigest(set): Promise<string>                        // sha256 hex
describeRestriction(r: Restriction): string                    // FR-02
describeUnmet(r: Restriction, reason: string): string          // FR-01, NFR-19
```

---

## Stage 2 — interface contracts and fakes (done 2026-09-06; WBS 1.5.1)

**Files**
- Done: `packages/core/src/assessment.ts`, `decision.ts`, `envelope.ts`, `protocol.ts`, `index.ts`.
- Create: `packages/core/src/fakes.ts`, `packages/core/src/fakes.test.ts`.

**Interfaces (done; amended 2026-09-13 for patent conformance; quoted so later stages have them)**
```ts
// assessment.ts
interface SituationalAssessment { at: number; camera: CameraAssessment; location?: LocationAssessment;
                                  display?: DisplayAssessment; objects?: ObjectAssessment; frameJpeg?: Uint8Array }
interface CameraAssessment { status: 'ok'|'denied'|'absent'|'obstructed'|'stale'; faces: FaceObservation[];
                             frame: {width:number;height:number}; inferenceMs: number }
interface FaceObservation { score: number; box: {x:number;y:number;w:number;h:number} }
interface LocationAssessment { status: 'ok'|'denied'|'unavailable'|'unsupported'; lat?; lon?; accuracyM? }
interface DisplayAssessment { status: 'ok'|'unsupported'|'denied'; isExtended?: boolean;
                              screens?: { isInternal: boolean }[] }            // claim 10
interface ObjectAssessment { status: 'ok'|'unavailable'; detections: { label: string; score: number }[] } // claim 9
interface AssessmentRequest { needLocation: boolean; needDisplay: boolean; needObjects: boolean; keepFrame: boolean }
interface Assessor { assess(req: AssessmentRequest): Promise<SituationalAssessment>; stop(): Promise<void> }

// decision.ts
type VerdictStatus = 'SATISFIED'|'UNSATISFIED'|'UNKNOWN'
type VerdictReason = 'OK'|'CAMERA_DENIED'|'CAMERA_UNAVAILABLE'|'NO_FACE'|'TOO_MANY_FACES'|'VIEWER_LIMIT_REACHED'
  |'NOT_ALLOWED_PERSON'|'DENIED_PERSON'|'LOCATION_DENIED'|'LOCATION_UNAVAILABLE'|'WRONG_LOCATION'
  |'RECORDING_DEVICE'|'RECORDING_CHECK_UNAVAILABLE'|'EXTERNAL_DISPLAY'|'DISPLAY_UNKNOWN'|'CONSENT_REFUSED'
  |'NOT_IMPLEMENTED'|'OFFLINE'
interface Verdict { type: RestrictionType; status: VerdictStatus; reason: VerdictReason }
interface AccessDecision { at; allow: boolean; verdicts: Verdict[]; unmet: RestrictionType[]; latencyMs }
interface ViewerTally { total: number; lastCount: number }                     // restriction (2)
interface EvaluationContext { viewerId: string; viewerTally: ViewerTally; recordSaConsent?: boolean;
                              online: boolean; faceScoreThreshold: number; objectScoreThreshold: number }
type ViewerState = 'CONCEALED'|'VISIBLE'|'AWAITING_SOURCE_PERMIT'|'REVOKED'|'CLOSED'
type ViewerEvent = {kind:'DECISION';decision}|{kind:'PERMIT_REQUESTED'}|{kind:'PERMIT_GRANTED';removed}
                 |{kind:'PERMIT_DENIED'}|{kind:'REVOKED'}|{kind:'CLOSE'}
interface AuditRecord { at; packageId; viewerId; state: ViewerState; allow; unmet; latencyMs }

// envelope.ts
interface ProtectedPackage { id; senderId; createdAt; contentType; title; restrictions: RestrictionSet;
                             restrictionDigest; iv; ciphertext; recipients: Record<string,string> }
type PackageView = Omit<ProtectedPackage,'recipients'> & { revoked: boolean; viewerTotal: number }
interface Jwk { kty: string; [k: string]: string|string[]|boolean|undefined }
interface DeviceIdentity { id: string; signingKey: Jwk; wrappingKey: Jwk }

// protocol.ts
interface AuthVerifyRequest { id; nonce; signature }
interface KeyRefusal { refused: true; reason: 'NOT_RECIPIENT'|'REVOKED'|'UNKNOWN_PACKAGE' }
interface SaSummary { at; faceCount; topScore: number|null; location?; displayExtended? }
type SourceEvent = REFUSED | PERMIT_REQUEST(+frameJpeg?: string) | DISPLAYED | CONCEALED   // 726, 728, 720, 430
interface ViewerTotalReport { total: number }                                  // POST /api/packages/:id/viewers
type PermitResponse = {decision:'REMOVE';remove}|{decision:'DENY'}|{decision:'REPLACE';restrictions}
type PushMessage = {channel:'source';packageId;event}|{channel:'recipient';packageId;permit}
                 |{channel:'recipient';packageId;revoked:true}
```

**Steps**
- [x] Write `packages/core/src/fakes.test.ts` first:
```ts
import { describe, expect, it } from 'vitest';
import { ScriptedAssessor, assessmentWithFaces } from './fakes.ts';

describe('ScriptedAssessor (M3 test double for SS2)', () => {
  it('replays assessments in order and repeats the last one (NFR-14 seam)', async () => {
    const a = new ScriptedAssessor([assessmentWithFaces(1), assessmentWithFaces(2)]);
    const req = { needLocation: false, needDisplay: false, needObjects: false, keepFrame: false };
    expect((await a.assess(req)).camera.faces).toHaveLength(1);
    expect((await a.assess(req)).camera.faces).toHaveLength(2);
    expect((await a.assess(req)).camera.faces).toHaveLength(2);
    await a.stop();
    expect(a.stopped).toBe(true);
  });
});
```
- [x] Run `npm test -w packages/core`; confirm it fails on the missing module.
- [x] Create `packages/core/src/fakes.ts`:
```ts
import type { AssessmentRequest, Assessor, SituationalAssessment } from './assessment.ts';

/** Builds an assessment with n confident faces. Faces are laid out left to right. */
export function assessmentWithFaces(n: number, overrides: Partial<SituationalAssessment> = {}): SituationalAssessment {
  const faces = Array.from({ length: n }, (_, i) => ({
    score: 0.9,
    box: { x: (i + 0.5) / (n + 1) - 0.1, y: 0.3, w: 0.2, h: 0.3 },
  }));
  return {
    at: Date.now(),
    camera: { status: 'ok', faces, frame: { width: 640, height: 480 }, inferenceMs: 12 },
    ...overrides,
  };
}

/** SS2 stand-in: plays a script of assessments, then repeats the last one. Never touches a camera. */
export class ScriptedAssessor implements Assessor {
  stopped = false;
  private index = 0;
  constructor(private readonly script: SituationalAssessment[]) {
    if (script.length === 0) throw new Error('ScriptedAssessor needs at least one assessment');
  }
  assess(_req: AssessmentRequest): Promise<SituationalAssessment> {
    const item = this.script[Math.min(this.index, this.script.length - 1)] as SituationalAssessment;
    this.index += 1;
    return Promise.resolve(item);
  }
  stop(): Promise<void> {
    this.stopped = true;
    return Promise.resolve();
  }
}
```
  Note `private readonly script` in a constructor is a parameter property and is **not erasable**;
  write it as an explicit field assignment instead:
```ts
export class ScriptedAssessor implements Assessor {
  stopped = false;
  private index = 0;
  private readonly script: SituationalAssessment[];
  constructor(script: SituationalAssessment[]) {
    if (script.length === 0) throw new Error('ScriptedAssessor needs at least one assessment');
    this.script = script;
  }
  // assess / stop as above
}
```
- [x] Export `ScriptedAssessor`, `assessmentWithFaces` from `index.ts`.
- [x] `npm test -w packages/core` green; `npm run typecheck` green.
- [x] Commit: `core: scripted assessor fake for M3 seams (NFR-14)`.

**Verification.** `npm test -w packages/core` prints 3 test files passed.

---

## Stage 3 — SS1 crypto core and key release gate (Christopher; WBS 1.1.1, 1.1.2, 1.1.5, 1.2.1)

**Files**
- Create `packages/core/src/crypto.ts`, `packages/core/src/crypto.test.ts`.
- Create `packages/web/src/ss1/keystore.ts` (IndexedDB), `packages/web/src/ss1/keyGate.ts`.
- Modify `packages/core/src/index.ts` to export the new functions.

**Consumes.** `canonicalize`, `RestrictionSet`, `Jwk` from Stages 1–2.
**Provides.** Everything in the code block below, used by Stages 6, 7, 8.

**Key timing (patent col. 4 ll. 19–22, Fig. 7A 716–718).** The destination device fetches and unwraps
the content key only after the first allowing decision, never at open time. `keyGate.ts` is unchanged
by this; the caller (Stage 5's hook) decides when to call `armGate`. Content encryption and decryption
landed with PR #1 (2026-09-13); key wrapping, device identity, `keystore.ts` and `keyGate.ts` are open.

**Steps**
- [ ] `crypto.test.ts` first:
```ts
import { describe, expect, it } from 'vitest';
import {
  bindingAad, decryptContent, encryptContent, generateContentKey, generateDeviceKeys,
  exportPublicJwk, signChallenge, unwrapContentKey, verifyChallenge, wrapContentKey,
} from './crypto.ts';
import type { RestrictionSet } from './restrictions.ts';

const set: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
const tampered: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 5 }] };
const id = '5e2d1b7e-0c4b-4a8f-9d55-1c0f3a2b7e01';
const plain = new TextEncoder().encode('hello, guarded world');

describe('SS1 content protection', () => {
  it('encrypts and decrypts with the restrictions as AAD (FR-08, FR-10, FR-16)', async () => {
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    const out = await decryptContent(key, iv, ciphertext, id, set);
    expect(new TextDecoder().decode(out)).toBe('hello, guarded world');
  });

  it('refuses to decrypt when the restrictions were altered (FR-09, UC-05 E1)', async () => {
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    await expect(decryptContent(key, iv, ciphertext, id, tampered)).rejects.toThrow();
  });

  it('refuses to decrypt when the ciphertext is moved to another package id (FR-09)', async () => {
    const key = await generateContentKey();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    await expect(decryptContent(key, iv, ciphertext, 'another-id', set)).rejects.toThrow();
  });

  it('wraps a content key for a recipient and only that recipient unwraps it (FR-14, FR-15)', async () => {
    const key = await generateContentKey();
    const alice = await generateDeviceKeys();
    const bob = await generateDeviceKeys();
    const wrapped = await wrapContentKey(key, await exportPublicJwk(alice.wrapping));
    const unwrapped = await unwrapContentKey(wrapped, alice.wrapping.privateKey);
    expect(unwrapped.extractable).toBe(false);
    await expect(unwrapContentKey(wrapped, bob.wrapping.privateKey)).rejects.toThrow();
    const { iv, ciphertext } = await encryptContent(key, plain, id, set);
    expect(await decryptContent(unwrapped, iv, ciphertext, id, set)).toEqual(plain);
  });

  it('signs and verifies a login challenge (FR-14)', async () => {
    const dev = await generateDeviceKeys();
    const pub = await exportPublicJwk(dev.signing);
    const sig = await signChallenge('nonce-123', dev.signing.privateKey);
    expect(await verifyChallenge('nonce-123', sig, pub)).toBe(true);
    expect(await verifyChallenge('nonce-124', sig, pub)).toBe(false);
  });

  it('AAD is package id, newline, canonical restrictions', () => {
    expect(new TextDecoder().decode(bindingAad(id, set))).toBe(
      `${id}\n{"restrictions":[{"max":1,"type":"NUM_VIEWERS"}],"version":1}`,
    );
  });
});
```
- [ ] Run; confirm failure on missing module.
- [ ] Create `crypto.ts`:
```ts
import { canonicalize } from './canonical.ts';
import type { Jwk } from './envelope.ts';
import type { RestrictionSet } from './restrictions.ts';

const subtle = globalThis.crypto.subtle;
const utf8 = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s: string): Uint8Array {
  const padded = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** FR-09: the bytes authenticated alongside the ciphertext. Package id plus canonical restrictions. */
export function bindingAad(packageId: string, set: RestrictionSet): Uint8Array {
  return utf8.encode(`${packageId}\n${canonicalize(set)}`);
}

/** Extractable so it can be wrapped per recipient. It exists unwrapped only on the sender device. */
export function generateContentKey(): Promise<CryptoKey> {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function encryptContent(
  key: CryptoKey, plaintext: Uint8Array, packageId: string, set: RestrictionSet,
): Promise<{ iv: string; ciphertext: string }> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: bindingAad(packageId, set), tagLength: 128 }, key, plaintext,
  );
  return { iv: toBase64Url(iv), ciphertext: toBase64Url(new Uint8Array(ct)) };
}

/** Rejects (OperationError) when ciphertext, package id or restrictions were altered. */
export async function decryptContent(
  key: CryptoKey, iv: string, ciphertext: string, packageId: string, set: RestrictionSet,
): Promise<Uint8Array> {
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64Url(iv), additionalData: bindingAad(packageId, set), tagLength: 128 },
    key, fromBase64Url(ciphertext),
  );
  return new Uint8Array(pt);
}

const RSA_OAEP = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;
const ECDSA_GEN = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;

/** Private halves are non-extractable: the browser never hands JavaScript the raw key (FR-07 analogue). */
export async function generateDeviceKeys(): Promise<{ signing: CryptoKeyPair; wrapping: CryptoKeyPair }> {
  const signing = await subtle.generateKey(ECDSA_GEN, false, ['sign', 'verify']);
  const wrapping = await subtle.generateKey(
    { ...RSA_OAEP, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, false, ['wrapKey', 'unwrapKey'],
  );
  return { signing, wrapping };
}

export async function exportPublicJwk(pair: CryptoKeyPair): Promise<Jwk> {
  return (await subtle.exportKey('jwk', pair.publicKey)) as Jwk;
}

export async function wrapContentKey(contentKey: CryptoKey, recipientWrappingJwk: Jwk): Promise<string> {
  const pub = await subtle.importKey('jwk', recipientWrappingJwk as JsonWebKey, RSA_OAEP, true, ['wrapKey']);
  const wrapped = await subtle.wrapKey('raw', contentKey, pub, { name: 'RSA-OAEP' });
  return toBase64Url(new Uint8Array(wrapped));
}

/** The unwrapped content key is non-extractable and decrypt-only. */
export function unwrapContentKey(wrapped: string, wrappingPrivateKey: CryptoKey): Promise<CryptoKey> {
  return subtle.unwrapKey(
    'raw', fromBase64Url(wrapped), wrappingPrivateKey, { name: 'RSA-OAEP' },
    { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
}

export async function signChallenge(nonce: string, signingPrivateKey: CryptoKey): Promise<string> {
  const sig = await subtle.sign(ECDSA_SIGN, signingPrivateKey, utf8.encode(nonce));
  return toBase64Url(new Uint8Array(sig));
}

export async function verifyChallenge(nonce: string, signature: string, signingJwk: Jwk): Promise<boolean> {
  const pub = await subtle.importKey('jwk', signingJwk as JsonWebKey, ECDSA_GEN, true, ['verify']);
  return subtle.verify(ECDSA_SIGN, pub, fromBase64Url(signature), utf8.encode(nonce));
}
```
- [ ] Export all of it from `index.ts`. Tests green under Node (Node 24's `globalThis.crypto` is Web Crypto).
- [ ] Create `packages/web/src/ss1/keystore.ts`:
```ts
import { generateDeviceKeys } from '@guarded-view/core';

const DB = 'guarded-view-keys';
const STORE = 'device';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function get<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function put(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export interface DeviceKeys { signing: CryptoKeyPair; wrapping: CryptoKeyPair }

/**
 * FR-07 by analogue: CryptoKey objects are structured-cloned into IndexedDB with extractable=false,
 * so the raw private material is never readable from JavaScript. Not hardware-backed; documented.
 */
export async function getOrCreateDeviceKeys(): Promise<DeviceKeys> {
  const db = await open();
  const existing = await get<DeviceKeys>(db, 'keys');
  if (existing) return existing;
  const fresh = await generateDeviceKeys();
  await put(db, 'keys', fresh);
  return fresh;
}

export async function getAccountId(): Promise<string | undefined> {
  return get<string>(await open(), 'accountId');
}
export async function setAccountId(id: string): Promise<void> {
  return put(await open(), 'accountId', id);
}
```
- [ ] Create `packages/web/src/ss1/keyGate.ts`:
```ts
import { decryptContent, type RestrictionSet } from '@guarded-view/core';

/**
 * The Key Release Gate. Holds the unwrapped content key in module scope, never in React state.
 * `release()` decrypts into one buffer we own and returns an object URL. `conceal()` overwrites the
 * buffer, revokes the URL and drops references. JavaScript cannot guarantee memory is wiped; this is
 * the strongest available approximation and the docs say so (FR-16, NFR-11).
 */
let contentKey: CryptoKey | null = null;
let plaintext: Uint8Array | null = null;
let objectUrl: string | null = null;

export function armGate(key: CryptoKey): void {
  contentKey = key;
}

export async function release(
  pkg: { id: string; iv: string; ciphertext: string; contentType: string; restrictions: RestrictionSet },
): Promise<string> {
  if (!contentKey) throw new Error('gate not armed');
  conceal();
  plaintext = await decryptContent(contentKey, pkg.iv, pkg.ciphertext, pkg.id, pkg.restrictions);
  objectUrl = URL.createObjectURL(new Blob([plaintext], { type: pkg.contentType }));
  return objectUrl;
}

export function conceal(): void {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  if (plaintext) plaintext.fill(0);
  plaintext = null;
}

export function disarmGate(): void {
  conceal();
  contentKey = null;
}
```
- [ ] Commit: `ss1: content encryption with restriction AAD, key wrapping, device identity, key gate (FR-07, FR-08, FR-09, FR-10, FR-14, FR-15, FR-16)`.

**Verification.** `npm test -w packages/core` shows the six crypto tests passing, including the two
tamper cases rejecting. `npm run typecheck` green. Record FR-09 in `TEST-RECORD.md` as **T, pass**.

**M3 demo for SS1.** A test run on screen plus a small page (`packages/web/src/ss1/Ss1Demo.tsx`,
optional) that encrypts typed text with a restriction, shows the ciphertext, lets the presenter edit
the restriction JSON, and shows decryption fail.

---

## Stage 4 — SS2 capture and detection (Fergie; code landed 2026-09-06, phone verification pending; WBS 1.2.1–1.2.5)

**Files**
- Create `packages/web/src/ss2/camera.ts`, `faceDetector.ts`, `location.ts`, `display.ts`,
  `browserAssessor.ts`, `AssessorDemo.tsx`.
- `packages/web/public/models/` populated by `npm run models` (wasm folder + `blaze_face_short_range.tflite`).

**Consumes.** `Assessor`, `AssessmentRequest`, `SituationalAssessment`, `FaceObservation`,
`CameraAssessment`, `LocationAssessment`, `DisplayAssessment`, `ObjectAssessment` from Stage 2.
**Provides.** `class BrowserAssessor implements Assessor` and `createBrowserAssessor(video: HTMLVideoElement)`.

**Constants (refined by Stage R).** `FRAME_WIDTH = 320`, `FRAME_HEIGHT = 240`, `OBSTRUCTED_LUMA = 20`,
`STALE_MS = 2500`.

**Steps**
- [x] `camera.ts`:
```ts
export interface CameraHandle { stream: MediaStream; video: HTMLVideoElement; stop(): void }

/** FR-04, FR-06: front camera only; this getUserMedia call is the platform consent prompt. */
export async function openFrontCamera(video: HTMLVideoElement): Promise<CameraHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 30 } },
    audio: false,
  });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  return { stream, video, stop: () => stream.getTracks().forEach((t) => t.stop()) };
}

/**
 * FR-05: a covered lens produces frames that are uniformly dark. Mean luma of a 32x24 downsample
 * under OBSTRUCTED_LUMA means "obstructed". The canvas is reused and cleared; no pixels are kept.
 */
const probe = document.createElement('canvas');
probe.width = 32; probe.height = 24;
export function meanLuma(video: HTMLVideoElement): number {
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 255;
  ctx.drawImage(video, 0, 0, 32, 24);
  const { data } = ctx.getImageData(0, 0, 32, 24);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
  }
  ctx.clearRect(0, 0, 32, 24);
  return sum / (data.length / 4);
}
```
- [x] `faceDetector.ts`:
```ts
import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import type { FaceObservation } from '@guarded-view/core';

let detector: FaceDetector | null = null;

/** Loads WASM and the BlazeFace short-range model from this origin (no internet, NFR-23 posture). */
export async function getFaceDetector(): Promise<FaceDetector> {
  if (detector) return detector;
  const vision = await FilesetResolver.forVisionTasks('/models/wasm');
  const make = (delegate: 'GPU' | 'CPU') =>
    FaceDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite', delegate },
      runningMode: 'VIDEO',
      // Deliberately low: the engine applies faceScoreThreshold itself, so the record shows weak faces too.
      minDetectionConfidence: 0.3,
    });
  try {
    detector = await make('GPU');
  } catch {
    detector = await make('CPU');
  }
  return detector;
}

export function detectFaces(det: FaceDetector, video: HTMLVideoElement, nowMs: number): FaceObservation[] {
  const w = video.videoWidth || 1;
  const h = video.videoHeight || 1;
  return det.detectForVideo(video, nowMs).detections.map((d) => ({
    score: d.categories[0]?.score ?? 0,
    box: {
      x: (d.boundingBox?.originX ?? 0) / w,
      y: (d.boundingBox?.originY ?? 0) / h,
      w: (d.boundingBox?.width ?? 0) / w,
      h: (d.boundingBox?.height ?? 0) / h,
    },
  }));
}
```
- [x] `location.ts`:
```ts
import type { LocationAssessment } from '@guarded-view/core';

export function assessLocation(): Promise<LocationAssessment> {
  if (!('geolocation' in navigator)) return Promise.resolve({ status: 'unsupported' });
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ status: 'ok', lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy }),
      (e) => resolve({ status: e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable' }),
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 10000 },
    );
  });
}
```
- [x] `display.ts`:
```ts
import type { DisplayAssessment } from '@guarded-view/core';

/** Patent (8), claim 10. `screen.isExtended` needs no permission; absent on Android Chrome (Stage R q3). */
export function assessDisplay(): DisplayAssessment {
  const s = screen as Screen & { isExtended?: boolean };
  if (typeof s.isExtended !== 'boolean') return { status: 'unsupported' };
  return { status: 'ok', isExtended: s.isExtended };
}
```
- [x] `browserAssessor.ts`:
```ts
import type { AssessmentRequest, Assessor, CameraAssessment, SituationalAssessment } from '@guarded-view/core';
import { meanLuma, openFrontCamera, type CameraHandle } from './camera.ts';
import { detectFaces, getFaceDetector } from './faceDetector.ts';
import { assessLocation } from './location.ts';
import { assessDisplay } from './display.ts';

const OBSTRUCTED_LUMA = 20;
const STALE_MS = 2500;

/**
 * One pass per tick: acquire → analyse → discard (NFR-24). The only module in the app that touches
 * the camera. It imports nothing from ss1/ or ss3/ and has no way to receive content (NFR-13).
 */
export class BrowserAssessor implements Assessor {
  private cam: CameraHandle | null = null;
  private cameraError: 'denied' | 'absent' | null = null;
  private lastFrameTime = 0;
  private readonly video: HTMLVideoElement;
  constructor(video: HTMLVideoElement) {
    this.video = video;
  }

  async start(): Promise<void> {
    try {
      this.cam = await openFrontCamera(this.video);
      this.video.requestVideoFrameCallback?.(this.onFrame);
    } catch (e) {
      const name = e instanceof Error ? e.name : '';
      this.cameraError = name === 'NotAllowedError' ? 'denied' : 'absent';
    }
  }

  private onFrame = (): void => {
    this.lastFrameTime = performance.now();
    this.video.requestVideoFrameCallback?.(this.onFrame);
  };

  async assess(req: AssessmentRequest): Promise<SituationalAssessment> {
    const t0 = performance.now();
    const camera = await this.assessCamera(t0);
    const out: SituationalAssessment = { at: Date.now(), camera };
    if (req.needLocation) out.location = await assessLocation();
    if (req.needDisplay) out.display = assessDisplay();
    if (req.keepFrame && camera.status === 'ok') out.frameJpeg = await this.snapshotJpeg();
    return out;
  }

  private async assessCamera(t0: number): Promise<CameraAssessment> {
    const base = { faces: [], frame: { width: this.video.videoWidth, height: this.video.videoHeight }, inferenceMs: 0 };
    if (this.cameraError) return { ...base, status: this.cameraError };
    if (!this.cam) return { ...base, status: 'absent' };
    if (this.lastFrameTime && performance.now() - this.lastFrameTime > STALE_MS) return { ...base, status: 'stale' };
    if (meanLuma(this.video) < OBSTRUCTED_LUMA) return { ...base, status: 'obstructed' };
    const det = await getFaceDetector();
    const faces = detectFaces(det, this.video, performance.now());
    return { ...base, status: 'ok', faces, inferenceMs: Math.round(performance.now() - t0) };
  }

  /** Only reached under RECORD_SA with consent. 160 px wide, quality 0.5: enough to see how many people. */
  private async snapshotJpeg(): Promise<Uint8Array> {
    const c = document.createElement('canvas');
    c.width = 160; c.height = Math.round((160 * this.video.videoHeight) / Math.max(1, this.video.videoWidth));
    c.getContext('2d')?.drawImage(this.video, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.5));
    c.width = 0; c.height = 0;
    return new Uint8Array(await (blob ?? new Blob()).arrayBuffer());
  }

  async stop(): Promise<void> {
    this.cam?.stop();
    this.cam = null;
  }
}

export async function createBrowserAssessor(video: HTMLVideoElement): Promise<BrowserAssessor> {
  const a = new BrowserAssessor(video);
  await a.start();
  return a;
}
```
- [x] `AssessorDemo.tsx`: a screen with a `<video>`, a Start button, a 2000 ms interval calling
  `assess({needLocation:true, needDisplay:true, keepFrame:false})`, and a live table of
  `camera.status`, face count, each face score, `inferenceMs`, location status, display status, plus
  running median and p95 of `inferenceMs`. This is the M3 demo for SS2 and the Stage R instrument.
- [x] Wire `AssessorDemo` behind `?demo=ss2` in `App.tsx` until Stage 6 replaces `App.tsx`.
- [x] Commit: `ss2: browser assessor with MediaPipe face detection, obstruction, location, display (FR-04, FR-05, FR-06, FR-18, NFR-23, NFR-24)`.

**Verification.** On the phone at `https://<laptop-ip>:5173/?demo=ss2`: Start → permission prompt →
face count 1 with one person, 2 when a second enters; cover the lens → `obstructed`; `inferenceMs`
p95 printed. Record NFR-23/NFR-24 as **I** in `TEST-RECORD.md` pointing at `browserAssessor.ts`
(no network call, `frameJpeg` only under `keepFrame`).

**Patent conformance additions (2026-09-13; not started).** The core contract now carries
`objects?: ObjectAssessment`, `AssessmentRequest.needObjects` and `DisplayAssessment.screens`. The
engine already evaluates them; SS2 has to produce them. Until it does, `NO_EXT_RECORDING` and
`NO_EXT_DISPLAY` resolve to UNKNOWN and conceal, which is correct fail-closed behaviour, not a bug.
- [ ] `scripts/fetch-models.mjs`: also fetch
  `https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite`
  to `packages/web/public/models/efficientdet_lite0.tflite` (same skip-if-present logic as BlazeFace).
- [ ] `packages/web/src/ss2/objectDetector.ts` (patent (7), claim 9):
```ts
import { ObjectDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import type { ObjectDetection } from '@guarded-view/core';

let detector: ObjectDetector | null = null;

/** EfficientDet-Lite0 (COCO) from this origin. Loaded only when a package sets NO_EXT_RECORDING. */
export async function getObjectDetector(): Promise<ObjectDetector> {
  if (detector) return detector;
  const vision = await FilesetResolver.forVisionTasks('/models/wasm');
  const make = (delegate: 'GPU' | 'CPU') =>
    ObjectDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: '/models/efficientdet_lite0.tflite', delegate },
      runningMode: 'VIDEO',
      // Low on purpose: the engine applies objectScoreThreshold and the label set itself.
      scoreThreshold: 0.3,
      maxResults: 10,
    });
  try { detector = await make('GPU'); } catch { detector = await make('CPU'); }
  return detector;
}

/** Labels and scores only. Boxes and pixels never leave this function (NFR-24). */
export function detectObjects(det: ObjectDetector, video: HTMLVideoElement, nowMs: number): ObjectDetection[] {
  return det.detectForVideo(video, nowMs).detections.flatMap((d) =>
    d.categories.map((c) => ({ label: c.categoryName, score: c.score })));
}
```
  MediaPipe rejects two `detectForVideo` calls with the same timestamp on one task, but the face and
  object detectors are separate tasks, so passing the same `nowMs` to both is fine.
- [ ] `display.ts` (claim 10): keep `screen.isExtended`, and add the screen list from the Window
  Management API when permission is already granted. Never prompt from inside a tick; the viewer's
  consent gate (Stage 6) asks once.
```ts
import type { DisplayAssessment } from '@guarded-view/core';

type ScreenDetailsWindow = Window & { getScreenDetails?: () => Promise<{ screens: { isInternal: boolean }[] }> };

/** Patent (8), claim 10. Unsupported or not granted leaves `screens` absent, which the engine treats as UNKNOWN. */
export async function assessDisplay(): Promise<DisplayAssessment> {
  const s = screen as Screen & { isExtended?: boolean };
  if (typeof s.isExtended !== 'boolean') return { status: 'unsupported' };
  const w = window as ScreenDetailsWindow;
  if (!w.getScreenDetails) return { status: 'ok', isExtended: s.isExtended };
  try {
    const perm = await navigator.permissions.query({ name: 'window-management' as PermissionName });
    if (perm.state !== 'granted') return { status: 'ok', isExtended: s.isExtended };
    const { screens } = await w.getScreenDetails();
    return { status: 'ok', isExtended: s.isExtended, screens: screens.map((x) => ({ isInternal: x.isInternal })) };
  } catch {
    return { status: 'ok', isExtended: s.isExtended };
  }
}

/** Called once from the consent gate on a user gesture when the set contains NO_EXT_DISPLAY. */
export async function requestScreenDetails(): Promise<boolean> {
  const w = window as ScreenDetailsWindow;
  if (!w.getScreenDetails) return false;
  try { await w.getScreenDetails(); return true; } catch { return false; }
}
```
- [ ] `browserAssessor.ts`: `if (req.needDisplay) out.display = await assessDisplay();` and, after the
  camera pass and only when `req.needObjects && camera.status === 'ok'`,
  `out.objects = { status: 'ok', detections: detectObjects(await getObjectDetector(), this.video, performance.now()) }`,
  with any thrown error producing `{ status: 'unavailable', detections: [] }`. Include the object pass
  in `inferenceMs` (NFR-01 covers the whole tick).
- [ ] `AssessorDemo.tsx`: `needObjects: true`; add columns for each detection's label and score and a
  "screens" column. This is the Stage R q3 and q6 instrument.
- [ ] Commit: `ss2: recording-device detection and screen details (FR-18, NFR-01, NFR-24)`.

**Verification (additions).** On the phone: hold a second phone in view → a `cell phone` row with a
score; put it away → no row. On the laptop with an external monitor extended → `isExtended: true` and
two screens; lid closed on the monitor → one screen with `isInternal: false`.

---

## Stage 5 — SS3 evaluation engine, state machine, tick loop, audit (Brian; WBS 1.3.2–1.3.5)

**Files**
- Create `packages/core/src/evaluate.ts`, `evaluate.test.ts`, `viewerMachine.ts`, `viewerMachine.test.ts`.
- Create `packages/web/src/ss3/useViewerSession.ts`, `packages/web/src/ss3/audit.ts`.
- Modify `packages/core/src/index.ts` exports.

**Consumes.** Stage 1 model, Stage 2 contracts and `ScriptedAssessor`, Stage 3 `armGate/release/conceal`.
**Provides.** `evaluate`, `evaluateRestriction`, `reduceViewer`, `effectiveRestrictions`,
`isNewRefusal`, `startTally`, `tallyViewers`, `RECORDING_DEVICE_LABELS`, `summarize`, `useViewerSession`.

**Constants.** `TICK_MS = 2000` (NFR-02 says ≤ 3000; Stage R may move it), `DEFAULT_FACE_THRESHOLD = 0.5`,
`DEFAULT_OBJECT_THRESHOLD = 0.5`.

**Steps**
- [x] `evaluate.test.ts` first. Minimum cases, each named for its requirement:
  1 face / max 1 → allow (FR-20). 2 faces / max 1 → `TOO_MANY_FACES` (FR-19, FR-23). 0 faces →
  `UNKNOWN NO_FACE` (FR-21). camera denied → `UNKNOWN CAMERA_DENIED` (NFR-21). camera stale →
  `CAMERA_UNAVAILABLE` (NFR-09). ALLOW_PEOPLE with viewer in list and 1 face → allow; viewer not in
  list → `NOT_ALLOWED_PERSON` (FR-15 at the edge). DENY_PEOPLE with viewer in list → `DENIED_PERSON`.
  MAX_VIEWERS is a running total (patent (2)): persisted total above max → `VIEWER_LIMIT_REACHED`
  before the camera; a rise in the face count adds viewers; a zero-face tick adds nothing.
  ALLOWED_LOCATION inside minus accuracy → allow; outside plus accuracy → `WRONG_LOCATION`;
  straddling or bad accuracy → `UNKNOWN`. NO_EXT_DISPLAY: one built-in, non-extended screen → allow;
  extended or two screens → `EXTERNAL_DISPLAY`; a lone external screen, missing screen list or
  missing `isExtended` → `UNKNOWN DISPLAY_UNKNOWN` (claim 10). NO_EXT_RECORDING: a `cell phone` at or
  above `objectScoreThreshold` → `RECORDING_DEVICE`; none → allow; objects missing or unavailable →
  `UNKNOWN RECORDING_CHECK_UNAVAILABLE` (claim 9). RECORD_SA consent false → `CONSENT_REFUSED`; true
  with a frame → satisfied. VIEW_TOGETHER → `NOT_IMPLEMENTED`. `latencyMs` equals `now - startedAt`.
  `unmet` is in `RESTRICTION_TYPES` order.
- [x] `evaluate.ts`. Landed 2026-09-13 and amended the same day for patent conformance. The code in
  `packages/core/src/evaluate.ts` is the reference; the sketch that used to sit here is in git history
  and is out of date (session maximum, advisory recording, `isExtended` alone).
- [x] `viewerMachine.test.ts` first: every transition in the reducer's header table, plus "REVOKED
  absorbs everything", "CLOSED absorbs everything", the M3 demo, and `isNewRefusal` once per refusal.
- [x] `viewerMachine.ts`. Landed 2026-09-13. `packages/core/src/viewerMachine.ts` is the reference: the
  transition table, `effectiveRestrictions` (a REMOVE of every restriction yields the empty set, which
  allows; patent 736), `isNewRefusal` (Fig. 7B 724 → 726 → 728), and the ORDERING CONTRACT at the top
  of the file. Stage 3's decryption always uses `pkg.restrictions` (the original), never the effective set.
- [ ] `packages/web/src/ss3/audit.ts`: `recordDecision(record: AuditRecord)` keeps the last 500 in
  memory for the measurement screen and POSTs to `/api/packages/:id/events` only the state changes
  (`DISPLAYED`, `CONCEALED`), never every tick. `REFUSED` and `PERMIT_REQUEST` are sent by the hook.
- [ ] `packages/web/src/ss3/useViewerSession.ts`, the tick loop as a React hook. Blocked on Stage 3's
  `keyGate.ts` and `unwrapContentKey`. Every numbered point of the ordering contract is marked below;
  keep the marks when you build it so a reviewer can check each one.
```ts
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  evaluate, effectiveRestrictions, hasRestriction, isNewRefusal, reduceViewer, startTally, summarize,
  tallyViewers, toBase64Url,
  type AccessDecision, type Assessor, type KeyRefusal, type PackageView, type PermitResponse,
  type RestrictionType, type SourceEvent, type ViewerEvent, type ViewerState,
} from '@guarded-view/core';
import { armGate, conceal, disarmGate, release } from '../ss1/keyGate.ts';

export const TICK_MS = 2000;
export const DEFAULT_FACE_THRESHOLD = 0.5;
export const DEFAULT_OBJECT_THRESHOLD = 0.5;

export interface ViewerApi {
  requestKey(id: string): Promise<string | KeyRefusal>;
  sendEvent(id: string, event: SourceEvent): Promise<void>;
  reportViewers(id: string, total: number): Promise<void>;
}

export interface ViewerSession {
  state: ViewerState;
  decision: AccessDecision | null;
  objectUrl: string | null;
  /** Every external event (permit, revoke, close) goes through here so leaving VISIBLE conceals first. */
  send(event: ViewerEvent): void;
}

export function useViewerSession(
  pkg: PackageView, assessor: Assessor | null, viewerId: string, recordSaConsent: boolean | undefined,
  permit: PermitResponse | null, api: ViewerApi, unwrap: (wrapped: string) => Promise<CryptoKey>,
  onDecision: (d: AccessDecision, state: ViewerState) => void,
): ViewerSession {
  const [state, dispatch] = useReducer(reduceViewer, 'CONCEALED');
  const [decision, setDecision] = useState<AccessDecision | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  // The ref is the source of truth for ordering; React state only mirrors it for rendering.
  const stateRef = useRef<ViewerState>('CONCEALED');
  const epoch = useRef(0);
  const keyArmed = useRef(false);
  const tally = useRef(startTally(pkg.viewerTotal));
  const reportedTotal = useRef(pkg.viewerTotal);
  const lastSent = useRef<readonly RestrictionType[] | null>(null);

  const transition = (event: ViewerEvent): ViewerState => {
    const prev = stateRef.current;
    const next = reduceViewer(prev, event);
    if (prev === 'VISIBLE' && next !== 'VISIBLE') { conceal(); epoch.current += 1; setObjectUrl(null); } // contract 1
    if (next === 'VISIBLE' && prev !== 'VISIBLE') lastSent.current = null;                                // contract 5
    if (event.kind === 'PERMIT_GRANTED') lastSent.current = null;                                          // contract 5
    stateRef.current = next;
    dispatch(event);
    return next;
  };

  const failClosed = (): void => {                                                                         // contract 4
    if (stateRef.current !== 'VISIBLE') return;
    transition({ kind: 'DECISION', decision: { at: Date.now(), allow: false, verdicts: [], unmet: [], latencyMs: 0 } });
  };

  useEffect(() => {
    if (!assessor) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const set = effectiveRestrictions(pkg.restrictions, permit);
    const req = {
      needLocation: hasRestriction(set, 'ALLOWED_LOCATION') !== undefined,
      needDisplay: hasRestriction(set, 'NO_EXT_DISPLAY') !== undefined,
      needObjects: hasRestriction(set, 'NO_EXT_RECORDING') !== undefined,
      keepFrame: hasRestriction(set, 'RECORD_SA') !== undefined && recordSaConsent === true,
    };
    const live = () => !cancelled && stateRef.current !== 'REVOKED' && stateRef.current !== 'CLOSED';

    // Ticks run one after another (setTimeout after each finishes), so an async release never overlaps
    // the next evaluation; external events still arrive through `transition` at any time.
    const tick = async (): Promise<void> => {
      try {
        const startedAt = performance.now();
        const sa = await assessor.assess(req);
        if (!live()) return;
        const d = evaluate(set, sa, {
          viewerId, viewerTally: tally.current, online: navigator.onLine,
          faceScoreThreshold: DEFAULT_FACE_THRESHOLD, objectScoreThreshold: DEFAULT_OBJECT_THRESHOLD,
          ...(recordSaConsent !== undefined ? { recordSaConsent } : {}),
        }, startedAt, performance.now());
        tally.current = tallyViewers(tally.current, sa, DEFAULT_FACE_THRESHOLD);
        if (tally.current.total > reportedTotal.current) {
          reportedTotal.current = tally.current.total;
          void api.reportViewers(pkg.id, tally.current.total).catch(() => { reportedTotal.current = pkg.viewerTotal; });
        }
        setDecision(d);
        const wasVisible = stateRef.current === 'VISIBLE';
        const next = transition({ kind: 'DECISION', decision: d });
        onDecision(d, next);

        if (next === 'VISIBLE' && !wasVisible) {
          const mine = epoch.current;
          if (!keyArmed.current) {                                                                         // contract 2
            const wrapped = await api.requestKey(pkg.id);
            if (typeof wrapped !== 'string') { transition({ kind: 'REVOKED' }); return; }
            armGate(await unwrap(wrapped));
            keyArmed.current = true;
          }
          const url = await release(pkg);
          if (!live() || epoch.current !== mine || stateRef.current !== 'VISIBLE') { conceal(); return; } // contract 3
          setObjectUrl(url);
        }

        if (isNewRefusal(next, d, lastSent.current) && navigator.onLine) {                                // contract 5
          const summary = summarize(sa, DEFAULT_FACE_THRESHOLD);
          const at = Date.now();
          await api.sendEvent(pkg.id, { kind: 'REFUSED', at, viewerId, unmet: d.unmet, summary });
          await api.sendEvent(pkg.id, {
            kind: 'PERMIT_REQUEST', at, viewerId, unmet: d.unmet, summary,
            ...(sa.frameJpeg ? { frameJpeg: toBase64Url(sa.frameJpeg) } : {}),
          });
          lastSent.current = d.unmet;
          if (live() && stateRef.current === 'CONCEALED') transition({ kind: 'PERMIT_REQUESTED' });
        }
      } catch {
        failClosed();
      } finally {
        if (live()) timer = setTimeout(() => void tick(), TICK_MS);
      }
    };
    void tick();
    return () => { cancelled = true; clearTimeout(timer); failClosed(); };
  }, [assessor, pkg, viewerId, recordSaConsent, permit]);

  useEffect(() => () => { disarmGate(); void assessor?.stop(); }, [assessor]);

  return { state, decision, objectUrl, send: (event) => { transition(event); } };
}
```
  A `KeyRefusal` after an allowing decision can only mean the package was revoked or the account is
  not a recipient; both end the session, so the sketch maps it to `REVOKED` and Stage 6 shows the
  refusal reason from the body. A failed `sendEvent` leaves `lastSent` unchanged, so the next tick
  retries 726/728; an offline device sends nothing and says so (NFR-22).
- [x] Export `evaluate`, `evaluateRestriction`, `countFaces`, `haversineM`, `summarize`,
  `reduceViewer`, `effectiveRestrictions`, `isNewRefusal`, `startTally`, `tallyViewers`,
  `RECORDING_DEVICE_LABELS` from `index.ts`.
- [ ] Commit: `ss3: tick loop and audit (FR-22, FR-25, NFR-02, NFR-09)`.

**Verification.** `npm test -w packages/core`: all evaluate and machine tests pass. A Vitest run is
the M3 demo for SS3: `ScriptedAssessor([faces(1), faces(1), faces(2), faces(1)])` driven through
`evaluate` + `reduceViewer` prints `CONCEALED → VISIBLE → VISIBLE → CONCEALED → VISIBLE`. Record
FR-20, FR-21, FR-23, NFR-21 as **T, pass** in `TEST-RECORD.md`.

---

## Stage 6 — SS4 authoring flow and protected viewer (Amaurys; WBS 1.4.1–1.4.3)

**Files**
- Create `packages/web/src/ui/App.tsx` (replaces `src/App.tsx`; `main.tsx` imports `./ui/App.tsx`),
  `ui/Login.tsx`, `ui/Inbox.tsx`, `ui/Compose.tsx`, `ui/Viewer.tsx`, `ui/ConsentGate.tsx`,
  `ui/Indicator.tsx`, `ui/Refusal.tsx`, `ui/SenderPrompt.tsx`, `ui/presets.ts`.
- Create `packages/web/src/api.ts` (the client, contract below; Stage 7 makes the server real).
- Move the current `src/App.tsx` to `src/ui/SetupCheck.tsx` and keep it reachable at `?setup`.

**Consumes.** Stages 1–5. **Provides.** The screens; the `ApiClient` shape below (implemented in Stage 8).

```ts
// packages/web/src/api.ts
import type { AuditRecord, DeviceIdentity, KeyRefusal, PackageView, PermitResponse, ProtectedPackage,
              PushMessage, SourceEvent } from '@guarded-view/core';

export interface ApiClient {
  register(identity: DeviceIdentity): Promise<void>;                       // POST /api/identity/register
  login(id: string, sign: (nonce: string) => Promise<string>): Promise<void>; // GET challenge, POST verify, keep token
  users(): Promise<string[]>;                                              // GET /api/users
  send(pkg: ProtectedPackage): Promise<void>;                              // POST /api/packages
  inbox(): Promise<PackageView[]>;                                         // GET /api/inbox
  getPackage(id: string): Promise<PackageView>;                            // GET /api/packages/:id
  requestKey(id: string): Promise<string | KeyRefusal>;                    // POST /api/packages/:id/key
  revoke(id: string): Promise<void>;                                       // POST /api/packages/:id/revoke
  sendEvent(id: string, event: SourceEvent): Promise<void>;                // POST /api/packages/:id/events
  reportViewers(id: string, total: number): Promise<void>;                 // POST /api/packages/:id/viewers
  respondPermit(id: string, permit: PermitResponse): Promise<void>;        // POST /api/packages/:id/permit
  audit(): Promise<AuditRecord[]>;                                         // GET /api/audit
  connect(onMessage: (m: PushMessage) => void): () => void;                // WS /ws?token=
}
```

**Screens and flows (exact).**
- `App.tsx`: screen state `'login' | 'inbox' | 'compose' | 'viewer'`; on load, `getAccountId()`
  from `ss1/keystore.ts`; if present, `login` silently and go to inbox, else `login` screen. Holds
  the WS connection and a list of `SourceEvent`s for the sender; renders `SenderPrompt` when the
  newest event is a `PERMIT_REQUEST`.
- `Login.tsx`: one text field "Pick a name" → `getOrCreateDeviceKeys()` → `register({id, signingKey,
  wrappingKey})` → `setAccountId(id)` → `login`. 409 shows "That name is taken; on a new device pick
  a new name" (one device per account, DECISIONS).
- `Compose.tsx`, **exactly four steps** (NFR-18), a progress row "1 2 3 4" at the top:
  1. Pick content: `<input type="file" accept="image/*">` or a text area. Title auto-filled from the
     file name.
  2. Pick recipients: checklist from `users()` minus self. At least one.
  3. Pick restrictions: toggles for the eight authorable types (`VIEW_TOGETHER` hidden), with a
     numeric field for `NUM_VIEWERS`/`MAX_VIEWERS` (the `MAX_VIEWERS` label reads "people in total,
     over every time it is opened"), a "use my location" button and radius for `ALLOWED_LOCATION`,
     a note under `NO_EXT_DISPLAY` reading "Needs a laptop's built-in screen with nothing plugged in;
     on a phone the content stays hidden unless you unlock it.", and a note under `NO_EXT_RECORDING`
     reading "The recipient's camera checks that no other phone is in view." Presets row (FR-13) from `presets.ts`: "Only them, alone" = `NUM_VIEWERS 1` +
     `ALLOW_PEOPLE [recipients]`; "Private, here" adds `ALLOWED_LOCATION 100 m`; saved sets in
     `localStorage` under `gv.presets`.
  4. Review: `describeRestriction()` for each (FR-02), recipient list, Send. Send does:
     `generateContentKey()` → `encryptContent(key, bytes, id, set)` → for each recipient
     `wrapContentKey(key, theirWrappingJwk)` (server returns wrapping keys in `users()`; extend the
     `users()` response to `{ id, wrappingKey }[]` in Stage 7) → `send(pkg)` → inbox.
- `Inbox.tsx`: two lists, "Received" and "Sent". Received rows show title, sender,
  `describeRestriction` summary, "Revoked" badge. Sent rows have a Revoke button (FR-24).
- `Viewer.tsx`: on mount `getPackage(id)`; a 403/404 or `revoked` → `Refusal` with "This was not
  sent to you" or "The sender withdrew this" (FR-01, NFR-19). The content key is **not** requested
  here: the hook fetches it after the first allowing decision (patent col. 4 ll. 19–22). Then
  `ConsentGate`: explanation text "To show this, your camera checks that only you are looking.
  Nothing is recorded or sent." with, if `NO_EXT_RECORDING`, "It also checks that no other phone is
  in view."; if `NO_EXT_DISPLAY`, a button that calls `requestScreenDetails()` (Stage 4) so the
  browser can ask about screens on a user gesture; and, if `RECORD_SA`, a second paragraph and a
  separate yes/no for keeping a picture for the sender (NFR-05, FR-06). Accept →
  `createBrowserAssessor(video)` → `useViewerSession(...)`. Renders: hidden `<video>` (the camera
  element the assessor owns), `Indicator` (a pulsing dot + "Checking your surroundings", FR-03,
  shown in every state but CLOSED), the content (`<img src={objectUrl}>` or decoded text) only when
  `state === 'VISIBLE'`, and `Refusal` with `describeUnmet()` per unmet type otherwise. There is no
  "ask" button: the hook notifies the sender and asks for removal automatically (claim 1 step 4), so
  `AWAITING_SOURCE_PERMIT` shows "We asked the sender to unlock this." and an offline device shows "A
  connection is needed to ask the sender." Close → `send({kind:'CLOSE'})`, `disarmGate()`.
- `SenderPrompt.tsx`: props `{ event: PERMIT_REQUEST SourceEvent; onRespond(p: PermitResponse) }`.
  Shows viewer id, `faceCount`, `topScore`, location if present, the frame if present, the unmet
  types in words, and three buttons: **Unlock** → `{decision:'REMOVE', remove: event.unmet}`,
  **Keep locked** → `{decision:'DENY'}`, **Allow up to N people** (number input, default
  `faceCount`) → `{decision:'REPLACE', restrictions:{version:1, restrictions:[{type:'NUM_VIEWERS',
  max:N}, ...others from the original set except NUM_VIEWERS]}}`. That is patent 734/736/750.

**Steps**
- [ ] Build each screen against `ScriptedAssessor` and an in-memory `ApiClient` stub
  (`packages/web/src/api.fake.ts`, arrays in memory, same interface). This stub is the M3 demo for SS4.
- [ ] Write the copy in `describe.ts` if a new reason appears; never inline English in components
  for refusals (NFR-19 single source).
- [ ] Commit per screen: `ui: compose flow in four steps (FR-02, FR-11, FR-12, FR-13, NFR-18)`,
  `ui: protected viewer with indicator and refusals (FR-01, FR-03, NFR-19, NFR-20)`,
  `ui: consent gate (FR-06, NFR-05)`, `ui: sender permit prompt (patent 730-736)`.

**Verification.** On a phone against the fake client: register, compose a photo to yourself with
"Only them, alone" in four taps, open it, see the indicator and the photo; the fake assessor scripted
`[1,1,2,1]` conceals on tick 3 with "Someone else can see the screen." and restores on tick 4.
Record NFR-18, FR-02, FR-01, FR-03 as **D** in `TEST-RECORD.md`.

---

## Stage 7 — server: identity, packages, key release broker, push, audit (Christopher broker, Brian shell; WBS 1.1.3, 1.1.4, 1.3.4)

**Files**
- Modify `packages/server/src/index.ts` (router, static serving, HTTPS demo mode).
- Create `packages/server/src/router.ts`, `auth.ts`, `routes.ts`, `push.ts`, `static.ts`,
  `routes.test.ts`.
- Modify `packages/server/src/db.ts`: add `viewer_total INTEGER NOT NULL DEFAULT 0` to
  `package_recipients` (patent (2), the persisted running total).
- Modify `packages/server/package.json`: add script `"demo": "GV_STATIC=../web/dist GV_HTTPS=1 node src/index.ts"`
  (use `cross-env`-free form: read `process.env` and document `set` for PowerShell in README).

**Consumes.** `parseRestrictionSet`, `verifyChallenge`, `restrictionDigest` from core; types from
`protocol.ts`, `envelope.ts`. **Provides.** The routes in `protocol.ts`'s header comment, exactly.

**Core logic that must be verbatim**
```ts
// auth.ts
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { verifyChallenge, type Jwk } from '@guarded-view/core';

export const CHALLENGE_TTL_MS = 2 * 60 * 1000;
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function issueChallenge(db: DatabaseSync, id: string, now = Date.now()): string {
  const nonce = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO challenges (id, nonce, expires_at) VALUES (?, ?, ?)').run(id, nonce, now + CHALLENGE_TTL_MS);
  return nonce;
}

/** FR-14: a session exists only after the registered device signed a fresh nonce. */
export async function verifyAndIssueToken(
  db: DatabaseSync, id: string, nonce: string, signature: string, now = Date.now(),
): Promise<{ token: string; expiresAt: number } | null> {
  const row = db.prepare('SELECT expires_at FROM challenges WHERE id = ? AND nonce = ?').get(id, nonce) as { expires_at: number } | undefined;
  db.prepare('DELETE FROM challenges WHERE nonce = ?').run(nonce);
  if (!row || row.expires_at < now) return null;
  const ident = db.prepare('SELECT signing_jwk FROM identities WHERE id = ?').get(id) as { signing_jwk: string } | undefined;
  if (!ident) return null;
  const okSig = await verifyChallenge(nonce, signature, JSON.parse(ident.signing_jwk) as Jwk);
  if (!okSig) return null;
  const token = randomBytes(32).toString('base64url');
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare('INSERT INTO sessions (token, id, expires_at) VALUES (?, ?, ?)').run(token, id, expiresAt);
  return { token, expiresAt };
}

export function authenticate(db: DatabaseSync, authorization: string | undefined, now = Date.now()): string | null {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
  if (!token) return null;
  const row = db.prepare('SELECT id, expires_at FROM sessions WHERE token = ?').get(token) as { id: string; expires_at: number } | undefined;
  return row && row.expires_at > now ? row.id : null;
}
```
```ts
// routes.ts — the key release broker (FR-14, FR-15, FR-17, FR-24)
export function releaseKey(db: DatabaseSync, packageId: string, requesterId: string, now = Date.now()):
  { wrappedKey: string } | KeyRefusal {
  const pkg = db.prepare('SELECT revoked_at FROM packages WHERE id = ?').get(packageId) as { revoked_at: number | null } | undefined;
  const audit = (kind: string, detail: unknown) =>
    db.prepare('INSERT INTO audit (at, package_id, actor_id, kind, detail_json) VALUES (?, ?, ?, ?, ?)')
      .run(now, packageId, requesterId, kind, JSON.stringify(detail));
  if (!pkg) { audit('KEY_REFUSED', { reason: 'UNKNOWN_PACKAGE' }); return { refused: true, reason: 'UNKNOWN_PACKAGE' }; }
  if (pkg.revoked_at !== null) { audit('KEY_REFUSED', { reason: 'REVOKED' }); return { refused: true, reason: 'REVOKED' }; }
  const row = db.prepare('SELECT wrapped_key FROM package_recipients WHERE package_id = ? AND recipient_id = ?')
    .get(packageId, requesterId) as { wrapped_key: string } | undefined;
  if (!row) { audit('KEY_REFUSED', { reason: 'NOT_RECIPIENT' }); return { refused: true, reason: 'NOT_RECIPIENT' }; }
  audit('KEY_RELEASED', {});
  return { wrappedKey: row.wrapped_key };
}
```
- Storing a package: validate body with `parseRestrictionSet(body.restrictions)`, recompute
  `restrictionDigest` and reject with 400 if it differs from `body.restrictionDigest`, require
  `senderId === authenticated id`, require every recipient id to exist in `identities`, insert into
  `packages` and `package_recipients` in one transaction (`db.exec('BEGIN')` … `COMMIT`).
- `GET /api/users` returns `{ users: { id, wrappingKey }[] }` (Stage 6 needs wrapping keys).
- `PackageView` responses never include `recipients`; `revoked = revoked_at !== null`;
  `viewerTotal` is the requesting recipient's `viewer_total` (0 for the sender's own view).
- `POST /api/packages/:id/viewers` `ViewerTotalReport`: requester must be a recipient; `total` must be
  a non-negative integer; `UPDATE package_recipients SET viewer_total = MAX(viewer_total, ?)` so a
  replayed or stale report never lowers it; audit `VIEWERS` with the new total; 204. The server stores
  the number and never compares it with the restriction (invariant 6).
- `POST /api/packages/:id/events`: requester must be a recipient; store in `audit` with
  `kind = event.kind`; push `{channel:'source', packageId, event}` to the sender's sockets.
- `POST /api/packages/:id/permit`: requester must be the sender; validate `REPLACE.restrictions` with
  `parseRestrictionSet`; push `{channel:'recipient', packageId, permit}` to every recipient socket.
- `POST /api/packages/:id/revoke`: sender only; `UPDATE packages SET revoked_at = ?`; push
  `{channel:'recipient', packageId, revoked:true}`; audit `REVOKED`.
- `push.ts`: `Map<accountId, Set<WebSocket>>`; WS upgrade reads `?token=` and authenticates it; a
  socket with a bad token is closed with code 4401.
- `static.ts`: when `GV_STATIC` is set, serve files from that directory with a mime map for
  `.html .js .css .json .webmanifest .wasm .tflite .png .svg .map`, `index.html` for unknown paths
  without a dot, `Cache-Control: no-store` on everything (nothing about this app should be cached).
- `index.ts`: when `GV_HTTPS=1`, `https.createServer({ cert, key }, handle)` from `../../certs/dev.pem`
  and `dev-key.pem`, listening on `0.0.0.0:8443`; otherwise the current http on `127.0.0.1:8787`.

**Steps**
- [ ] `routes.test.ts` with `node:test` and `openDatabase(':memory:')`: register two identities
  (generate keys with core in the test), store a package to one, `releaseKey` for the recipient
  returns a key and writes `KEY_RELEASED`; for the other returns `NOT_RECIPIENT`; after revoke
  returns `REVOKED`; audit has three rows (FR-14, FR-15, FR-17, FR-24). A viewers report of 2 then 1
  leaves `viewerTotal` at 2 in the next `GET /api/packages/:id`; a report from a non-recipient is 403.
- [ ] Implement, run, green.
- [ ] Commit: `server: identity, key release broker, packages, push, audit (FR-14, FR-15, FR-17, FR-24, FR-25, NFR-12)`.

**Verification.** `npm test -w packages/server` green. `curl` sequence in `README.md` "API smoke"
(add it): register → challenge → verify (signature produced by a Node one-liner using core) → users.

---

## Stage 8 — integration, source-override round trip, revocation (Brian; WBS 1.5.2)

**Files**
- Create `packages/web/src/api.ts` real implementation of `ApiClient` (fetch + WebSocket, token in memory
  and `sessionStorage` under `gv.token`).
- Modify `ui/Viewer.tsx`: the permit and revoke listeners, and the waiting copy.
- Modify `ui/App.tsx`: the WS connection; route `PushMessage`s to the open viewer or the sender list.

**The round trip, exactly (patent 724–760).**
1. A tick refuses (724): the reduced state is `CONCEALED` and `isNewRefusal` is true, whether the
   content was never shown or was just concealed from `VISIBLE` (Fig. 4 428).
2. The hook, without waiting for the recipient, sends `REFUSED` (726) then `PERMIT_REQUEST` (728) with
   `summary: summarize(sa, DEFAULT_FACE_THRESHOLD)` and `frameJpeg` only when `sa.frameJpeg` exists
   (only under RECORD_SA + consent), then `send({kind:'PERMIT_REQUESTED'})` → `AWAITING_SOURCE_PERMIT`.
   Viewer shows "We asked the sender to unlock this." Same unmet set on later ticks sends nothing; a
   different unmet set sends again (FR-25). Offline, nothing is sent and the viewer says a
   connection is needed (NFR-22); the next online tick sends.
3. Sender's `App` receives `{channel:'source', event}` → `SenderPrompt` (730–732). Their choice →
   `respondPermit(id, permit)`.
4. Viewer receives `{channel:'recipient', permit}`: `DENY` → `send({kind:'PERMIT_DENIED'})`, copy
   "The sender kept it locked." (734; the same refusal is not re-sent); `REMOVE`/`REPLACE` → store
   `permit` in state (this changes the `effectiveRestrictions` the tick evaluates) →
   `send({kind:'PERMIT_GRANTED', removed})`. Next tick: allow → `VISIBLE` (736 → 738–740, or 750 →
   758–760); not allow → `CONCEALED` and a new refusal against the new set (754 NO → 724).
5. `{channel:'recipient', revoked:true}` → `send({kind:'REVOKED'})` → copy "The sender withdrew
   this." Inbox marks it revoked.

**Steps**
- [ ] Implement `api.ts` (each method one `fetch`, `Authorization: Bearer`, JSON, throw on non-2xx
  except `requestKey` 403 which returns the `KeyRefusal` body).
- [ ] Wire steps 1–5. The hook owns 1–2; the viewer owns 4–5.
- [ ] Two-device test: laptop sends to phone.
- [ ] Commit: `integration: end-to-end send, view, conceal, permit round trip, revoke (FR-24, FR-25, NFR-10, NFR-22)`.

**Verification (this is M4).** Laptop composes a photo to the phone's account with `NUM_VIEWERS 1`.
Phone opens it alone → visible within 2 s. Second person steps in → concealed on the next tick with
"Someone else can see the screen." Laptop receives the REFUSED notification and, with no tap on the
phone, the permit prompt showing face count 2 → "Allow up to 2 people" → phone shows the photo
with both present. Laptop revokes → phone shows "The sender withdrew this." Record FR-24, FR-25,
NFR-10, NFR-16 as **D** in `TEST-RECORD.md`.

---

## Stage 9 — measurement harness and requirement record (all; WBS 1.5.3, 1.5.4)

**Files**
- Create `packages/web/src/ui/Measure.tsx` at `?measure`, `packages/core/src/fixtures/` JSON files,
  `packages/core/src/harness.test.ts`.
- Fill `TEST-RECORD.md`.

**Harness design.**
- **NFR-01 / NFR-02:** `Measure` runs 100 ticks of the real `BrowserAssessor` + `evaluate`, records
  `latencyMs` and inter-tick gap, prints p50/p95 and the count of gaps > 3000 ms. Pass when p95 ≤ 2000
  and zero gaps > 3000.
- **NFR-07 / NFR-08:** labelled fixtures. Each fixture is a `SituationalAssessment` recorded from a
  real session with a `label: 'authorized' | 'unauthorized'` (unauthorized = a second person present
  or a known non-recipient), captured by a "Record fixture" button in `Measure` that saves the SA
  minus `frameJpeg` as JSON. `harness.test.ts` replays every fixture through `evaluate` with
  `NUM_VIEWERS 1`: false accept = `allow && label==='unauthorized'`, false reject = `!allow &&
  label==='authorized'`. Prints both rates. Minimum 200 fixtures across the angles and distances the
  proposal's Section 5.4 names (library, bus, kitchen at night). Pass: FA ≤ 1%, FR ≤ 5%. A second
  fixture set labelled `phone-present` / `phone-absent` replays through `NO_EXT_RECORDING` the same
  way and reports its own rates, so the claim 9 check has a measured result rather than an assumed one.
- **NFR-03:** manual protocol in `RESEARCH-notes.md`: phone at 100% or a known level, screen on,
  viewer open on a visible photo for 60 minutes, Android battery stats before and after.
- **NFR-10:** in `Measure`, timestamp the tick that went `!allow → allow` and the moment
  `objectUrl` is set; report the difference; pass ≤ 5000 ms.
- **NFR-17:** `git ls-files packages | xargs wc -l` split by package; `web` is the platform-specific
  share. Record the percentage honestly even if above 20% (Low priority).
- Every other row is **T** (name the test), **D** (name the M4 step) or **I** (name the file).

**Verification.** `TEST-RECORD.md` has a result in every row. Commit:
`test: measurement harness and requirement record (NFR-01, NFR-02, NFR-07, NFR-08, NFR-10, NFR-17)`.

---

## Stage 10 — demo script and rehearsal (all; WBS 1.5.5)

**Files.** Create `DEMO.md` at the root: the exact sequence from Stage 8's verification with who
stands where, what each person says, and the recovery for each failure (camera denied → Settings path;
Wi-Fi absent → laptop hotspot named in the doc; phone CA missing → the fallback flag). Add
`npm run demo` (Stage 7's HTTPS static mode) so the showcase runs one process and no Vite.

**Verification.** Two full rehearsals on different days, timed, both under five minutes, with a
different team member driving each. Then Stage 10 ships and this file is distilled and deleted per its
header.

---

## Self-review

- **Coverage.** FR-01..25 and NFR-01..25 each appear in a stage's commit tag or verification line;
  FR-13 (presets) is in Stage 6; NFR-06 is Stage 4's permission handling; NFR-14 is the Stage 2 seam
  plus the folder split; NFR-15 is `README.md` (Stage 0) plus `DEMO.md` (Stage 10); NFR-20 is the
  Stage 6 consent copy verified by D.
- **Placeholders.** None: every constant has a value, every open decision is either made here with a
  rationale or listed in `ROADMAP.md` "Open items" as a sponsor question that does not block.
- **Interface consistency.** Names used across stages: `Assessor.assess/stop`,
  `SituationalAssessment`, `evaluate(set, sa, ctx, startedAt, now)`, `reduceViewer(state, event)`,
  `effectiveRestrictions(original, permit)`, `isNewRefusal(state, decision, lastSent)`,
  `startTally/tallyViewers`, `summarize(sa, threshold)`, `armGate/release/conceal/
  disarmGate`, `getOrCreateDeviceKeys/getAccountId/setAccountId`, `ApiClient` methods, `releaseKey`,
  `issueChallenge/verifyAndIssueToken/authenticate`. Each is defined in exactly one stage before use.
