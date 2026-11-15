# Guarded View — Requirement Test Record (M5)

Every requirement in the SRS (Module 8, Group 4, July 18 2026), the subsystem that owns it, how it is
verified, and the recorded result. M5 (Fri 27 Nov 2026) is complete when every row has a result.
Verification methods: **T** test (automated, name the test), **D** demonstration (name the demo step),
**M** measurement (name the harness run and the number), **I** inspection (name the file or document).

Fill in as work lands; do not wait for November. Tag the commit or test that provides the evidence.

## Functional requirements

| ID | Requirement (short) | Priority | Owner | Method | Evidence | Result |
|---|---|---|---|---|---|---|
| FR-01 | Display to the recipient the reason a viewing request was denied | High | SS4 | | | |
| FR-02 | Show the sender a summary of restrictions before sending | High | SS4 | | | |
| FR-03 | Indicate to the recipient that surroundings are being assessed while displayed | Medium | SS4 | | | |
| FR-04 | Obtain image data from the front camera solely to evaluate restrictions | High | SS2 | | | |
| FR-05 | Detect an absent, obstructed or unresponsive sensor and report it to the decision process | High | SS2 | D | `?demo=e2e` on the laptop, 2026-10-04: Chrome's default camera ("Camera Share") failed to start, SS2 reported `absent`, the engine returned CAMERA_UNAVAILABLE and the content stayed concealed; in the browser pane the blocked camera reported `denied` and concealed the same way | partial (2026-10-04): absent, denied and stale shown live on the desktop (stale: Chrome stops sending frames to a background window). A finger over the lens concealed through NO_FACE, not `obstructed`: light through the finger keeps the mean brightness above `OBSTRUCTED_LUMA` (20). Fail closed either way; the obstructed status itself is not shown live |
| FR-06 | Obtain consent through the platform permission mechanism before any sensor use | High | SS2/SS4 | | | |
| FR-07 | Hold decryption keys in the platform's secure storage | High | SS1 | | | |
| FR-08 | Transmit content only in encrypted form | High | SS1 | | | |
| FR-09 | Bind restrictions to content so neither can be substituted independently | High | SS1 | T | `core/src/crypto.test.ts` tamper case; `web/src/ss3/localKeyGate.test.ts`: "FR-09: a changed restriction set (wrong AAD) fails to decrypt and creates no object URL" | |
| FR-10 | Encrypt on the sender's device before content leaves it | High | SS1 | | | |
| FR-11 | Sender can attach one or more restrictions before sending | High | SS3/SS4 | T | `core/src/restrictions.test.ts` | |
| FR-12 | Sender can specify which recipients may open content | High | SS4/SS1 | | | |
| FR-13 | Sender can reuse a restriction set from an earlier send | Low | SS4 | | | |
| FR-14 | Verify identity before releasing any key | High | SS1 broker | | | |
| FR-15 | Refuse to release a key to any party the sender did not name | High | SS1 broker | | | |
| FR-16 | Decrypt only into recipient device memory | High | SS1 | T | `web/src/ss3/useViewerSession.test.ts`: "contract 1 ...: leaving VISIBLE conceals and drops the object URL before the state change is observable", "contract 4 ...: unmounting while VISIBLE conceals and disarms the gate"; `web/src/ss3/SecureRenderer.test.tsx`: "FR-20, FR-16: the content element exists only in VISIBLE with an object URL", "FR-16, NFR-11: nothing left in the DOM carries the old object URL after concealing" | partial (2026-09-20): the hook calls the gate at the right moment, proved against SS3's port; that the gate actually zeroes the buffer and revokes the URL is Stage 3's test and is not yet written. (2026-10-04) the demo gate in `web/src/ss3/localKeyGate.test.ts` proves the same behaviour for itself ("FR-16, NFR-11: conceal revokes the object URL and zeroes the plaintext buffer"); it is the single-device stand-in, not SS1's gate. (2026-10-04) the renderer never mounts content outside VISIBLE and leaves no URL in the DOM after concealing |
| FR-17 | Record time, requesting party and outcome of every key release request | Medium | SS3/server | T | `web/src/ss3/audit.test.ts`: "FR-17, NFR-12: four ticks with two state changes send two events", "FR-17: DISPLAYED on entering VISIBLE, CONCEALED with the unmet set on leaving", "FR-17: two packages are tracked independently" | partial (2026-09-20): the client records and reports; the server route and the stored row are Stage 7 |
| FR-18 | Assess surroundings on the recipient's own device before display | High | SS2 | | | |
| FR-19 | Determine whether anyone other than the recipient can view the screen | High | SS2/SS3 | T | `core/src/evaluate.test.ts`: "FR-19, FR-23: two faces under NUM_VIEWERS max 1 is TOO_MANY_FACES", "FR-19: ALLOW_PEOPLE … a second face", "FR-19: a person joining pushes the running total over the maximum on this tick" | partial (2026-09-13): SS3 half passes, a second face in the assessment is refused; SS2 live detection on a phone not yet verified. (2026-10-04) live on the laptop webcam through the whole pipeline (`?demo=e2e`): one face showed the decrypted photo, a second face (a photo held up on a phone) counted 2, TOO_MANY_FACES, concealed and asked the sender; screenshots in the ED2 folder, `Weekly Reports/Screenshots/2026-10-04/`. Phone still not checked |
| FR-20 | Display only when every restriction is satisfied | High | SS3 | T | `core/src/evaluate.test.ts`: "FR-20, claim 1 step 5(i): allows only when every verdict is SATISFIED", "FR-20, claim 9: NO_EXT_RECORDING with no recording device in view is satisfied", "FR-20, claim 10: NO_EXT_DISPLAY with one built-in screen and no extended desktop is satisfied", "FR-20, FR-23: one unmet restriction among many withholds display"; `core/src/viewerMachine.test.ts`: "FR-20: VISIBLE is reachable only through an allowing decision" | pass (2026-09-13), engine and state machine |
| FR-21 | Withhold when the assessment does not reach a confident result | High | SS3 | T | `core/src/evaluate.test.ts`: "FR-21: no face in frame is UNKNOWN NO_FACE", "FR-21: a face below the score threshold …", "FR-21: ALLOWED_LOCATION whose accuracy circle straddles the fence is UNKNOWN", "FR-21, NFR-21: an UNKNOWN verdict alone withholds display" | pass (2026-09-13) |
| FR-22 | Repeat the assessment at a fixed interval while displayed | High | SS3 | T | `web/src/ss3/useViewerSession.test.ts`: "FR-22, NFR-02: the assessment repeats every 2000 ms, inside the 3000 ms ceiling" (no tick before 1999 ms, four assessments over three intervals) | pass (2026-09-20) |
| FR-23 | Conceal when a restriction stops being satisfied | High | SS3 | T | `core/src/viewerMachine.test.ts`: "FR-23, Fig. 4 step 428: VISIBLE + DECISION(!allow) -> CONCEALED", "FR-23: a disallowing decision never leaves or produces VISIBLE", "M3 SS3 demo (FR-20, FR-23, NFR-14)" | pass (2026-09-20): the hook conceals and drops the object URL before the state change is observable (`web/src/ss3/useViewerSession.test.ts`: "contract 1 ...", "contract 1, contract 3 ...", both asserting the committed frame at the moment the key is dropped); against SS3's port, not SS1's gate. (2026-10-04) the renderer removes the image on the render where the state leaves VISIBLE, and on a hidden page or lost focus (`web/src/ss3/SecureRenderer.test.tsx`: "FR-23, NFR-11: VISIBLE -> CONCEALED removes the image on that same render", "FR-23: a hidden page removes the content and conceals the session", "FR-23: losing window focus removes the content until focus returns") |
| FR-24 | Sender can revoke access to delivered content | High | SS1 broker/SS3 | T | `web/src/ss3/useViewerSession.test.ts`: "FR-15, FR-24: a refused key after an allowing decision ends the session", "contract 3 ...: a release that resolves after the state left VISIBLE is concealed and discarded" | partial (2026-09-20): the viewer side ends the session and drops the key; the revoke route and the push are Stage 7 |
| FR-25 | Notify the sender when a viewing attempt is refused | Medium | SS4/server | T, D | `core/src/viewerMachine.test.ts`: "claim 1 step 4: the first refused decision of a session is a new refusal", "FR-25, claim 1 steps 4-5: a whole session requests on each new refusal and displays after removal"; delivery is the Stage 8 M4 step | partial (2026-09-20): the hook now sends REFUSED and PERMIT_REQUEST with the summary, once per refusal, not again after a denial and not at all offline (`web/src/ss3/useViewerSession.test.ts`: the four contract-5 tests and "FR-25, NFR-23: the permit request carries the summary and no frame without RECORD_SA consent"); delivery to the sender needs the Stage 7 server and Stage 8 wiring |

## Non-functional requirements

| ID | Requirement (short) | Priority | Owner | Method | Evidence | Result |
|---|---|---|---|---|---|---|
| NFR-01 | Access decision within 2 s for ≥ 95% of requests | High | SS3/SS2 | M | Instrument: `?demo=measure` (`web/src/ss3/Measure.tsx`) records decision latency per tick on the device; export the JSON and paste its text here | |
| NFR-02 | Re-assess at least every 3 s while displayed | High | SS3 | T, M | `web/src/ss3/useViewerSession.test.ts`: "FR-22, NFR-02: the assessment repeats every 2000 ms, inside the 3000 ms ceiling"; TICK_MS is 2000 and the next tick is scheduled after each one finishes | pass by test (2026-09-20); the measured interval on the phone, where inference time is added to it, is Stage R; instrument for the measured interval: `?demo=measure` (tick gap, gaps over 3000 ms) |
| NFR-03 | ≤ 10% battery per hour of continuous viewing | Medium | SS2 | M | | |
| NFR-04 | Implement the access control method in the sponsor's patent | High | all | I | `CLAUDE.md` "The patented method"; sponsor review | |
| NFR-05 | Explicit consent before any camera use, per recording and consent law | High | SS4 | | | |
| NFR-06 | Operate within host platform sensor and permission limits | High | SS2 | | | |
| NFR-07 | False accept (unauthorized viewer present, access granted) ≤ 1% of assessments | High | SS2/SS3 | M | Engine half, synthetic assessments only: `core/src/harness.test.ts` ("NFR-07, NFR-08: ...", "NFR-07: a refused situation the engine allows must carry a documented threshold gap"). Measured rate: `?demo=measure`, labelled trials | |
| NFR-08 | False reject (legitimate situation refused) ≤ 5% of assessments | Medium | SS2/SS3 | M | Engine half, synthetic assessments only: `core/src/harness.test.ts`. Measured rate: `?demo=measure`, labelled trials | |
| NFR-09 | Conceal displayed content if the assessment stops returning results | High | SS3 | T | `web/src/ss3/useViewerSession.test.ts`: "NFR-09: an assessment that stops returning results conceals" (a stale camera while VISIBLE), "contract 4 (FR-21, NFR-21): a throw inside a tick conceals"; `core/src/evaluate.test.ts`: "NFR-09, NFR-21: camera stale/obstructed/absent ..." | pass (2026-09-20) |
| NFR-10 | Restore display within 5 s of the assessment returning to satisfied | Medium | SS3 | T, M | `web/src/ss3/useViewerSession.test.ts`: "FR-20, FR-23, NFR-14: the M3 demo through the hook ..." restores on the very next tick, 2 s; `core/src/harness.test.ts`: "NFR-10, logic only: display returns on the first tick after the situation clears, inside 5000 ms"; instrument: `?demo=measure` (marked return to VISIBLE, which excludes key release and render) | partial (2026-09-20): the logic restores within one tick; the measured time on the phone is Stage R |
| NFR-11 | Content encrypted at every point outside authorized recipient memory | High | SS1 | T, I | `web/src/ss3/useViewerSession.test.ts`: the four contract-1 and contract-3 tests, plus "contract 1, contract 3 ...: a permit arriving mid-release conceals and the old release is discarded"; the plaintext never enters React state, only the object URL does; `web/src/ss3/SecureRenderer.test.tsx`: "FR-16, NFR-11: nothing left in the DOM carries the old object URL after concealing" | partial (2026-09-20): the key path is SS3's port standing in for Stage 3, so the ordering is proved but the gate's own memory behaviour is not |
| NFR-12 | Retain a record of every access decision with requesting party and outcome | Medium | SS3 | T | `web/src/ss3/audit.test.ts`: "NFR-12: keeps a record of every decision, capped at the most recent 500", "NFR-12: the in-memory record survives a failed send" | partial (2026-09-20): every decision is recorded on the device, the most recent 500 kept; the server-side log is Stage 7 |
| NFR-13 | The assessment component cannot reach decrypted content | High | SS2/SS3 | I | `core/src/assessment.ts` interface has no content path | |
| NFR-14 | Assessment and cryptography separable without modifying the other | Medium | all | I | `core/src/fakes.test.ts` (assessor seam, ScriptedAssessor); crypto side pending Stage 3 | |
| NFR-15 | Documentation sufficient for a new team to build and run from source | Medium | all | I | `README.md` | |
| NFR-16 | Operate on at least one mobile platform and one desktop browser | High | SS4 | D | | |
| NFR-17 | Platform-specific code ≤ 20% of the codebase | Low | all | M | line count `packages/web` vs total: `npm run measure:size` prints the number and the rule | |
| NFR-18 | Protect and send in ≤ 4 steps | High | SS4 | D | | |
| NFR-19 | Refusal reasons in language assuming no technical knowledge | High | SS4 | I | `core/src/describe.ts` | |
| NFR-20 | First-time recipient can open permitted content without external instruction | Medium | SS4 | D | | |
| NFR-21 | Conceal whenever the state of the surroundings cannot be determined | High | SS3 | T | `core/src/evaluate.test.ts`: "NFR-21: camera permission denied …", "NFR-09, NFR-21: camera stale/obstructed/absent …", "NFR-21: ALLOWED_LOCATION with missing/negative/NaN/infinite accuracy …", "NFR-21: NO_EXT_RECORDING without an object check, or with the detector unavailable, is UNKNOWN", "NFR-21, claim 10: a lone screen that is not the built-in panel could be a projector, so UNKNOWN", "NFR-21: NO_EXT_DISPLAY without screen details, unsupported, denied or not assessed is UNKNOWN DISPLAY_UNKNOWN", "NFR-21: RECORD_SA with consent but no captured frame …" | pass (2026-09-13) |
| NFR-22 | Conceal when offline and a check cannot be performed locally | High | SS3 | T | `core/src/evaluate.test.ts`: "NFR-22: every check runs locally, so being offline changes no verdict" (all nine types, four assessments, online vs offline decisions identical) | pass (2026-09-13): no check needs the network, so offline never skips a check; and (2026-09-20) `web/src/ss3/useViewerSession.test.ts`: "NFR-22: an offline device sends no permit request and stays concealed" |
| NFR-23 | Process all camera data on device; never transmit it | High | SS2 | I | `web/src/ss2/browserAssessor.ts`: no network call anywhere in `ss2/`; `frameJpeg` only when `keepFrame` | pass, inspection (2026-09-06) |
| NFR-24 | Discard camera data immediately after each assessment; retain no images | High | SS2 | I | `web/src/ss2/browserAssessor.ts`: one pass per tick, probe canvas cleared, no frame stored; `frameJpeg` only under RECORD_SA consent | pass, inspection (2026-09-06) |
| NFR-25 | Retain access decision records no longer than 90 days | Medium | server | T | `server/src/db.test.ts` | pass (2026-09-06) |

## 2026-10-25 — Fergie: 14.2 identity restrictions and M9 local key gate

Task labels supplied by Fergie: Task 4.2, 14.2 Identity-Based Restrictions (due 2026-10-25),
and Task 4.1, M9 Key Released Only Under ALLOW (due 2026-10-24).

| Scope | Evidence | Recorded result |
|---|---|---|
| 14.2 account membership | `packages/core/src/decision.test.ts`: allow-listed, unlisted, denied and non-denied accounts; overlapping lists | pass, automated |
| 14.2 confident single viewer | Same suite: zero/multiple faces, all non-ok camera states, below/at threshold, missing account | pass, automated |
| M9 local SS3-to-SS1 gate | `packages/core/src/keyRelease.test.ts`: real non-extractable AES-GCM encrypt/decrypt round trip after ALLOW | pass, automated |
| M9 withhold | Same suite: UNSATISFIED/UNKNOWN never call provider; another restriction can block an allowed identity | pass, automated |
| M9 asynchronous release | Same suite: late key discarded after conceal/new refusal; invalid sets and provider errors fail closed; extractable key rejected | pass, automated |
| Integration checks | `npm run check`: typecheck all workspaces, 153 core tests, 47 web tests, 1 server test, web production build | pass, 2026-10-25 |
| Demo | `packages/web/src/ss2/AssessorDemo.tsx`, `?demo=ss2`: account/restriction selectors, per-restriction verdicts, demo key status | build/typecheck pass; live camera demonstration pending |

### Scope and remaining integration

These tests verify local restriction evaluation and the local key-release gate. They do not prove
FR-14 authentication or FR-15 broker authorization. The server currently exposes only health and
WebSocket scaffolding; the authenticated key endpoint and SS1 wrapping/unwrapping are absent.
The provider injected into `createKeyReleaseGate` is the SS1 integration seam. The demo provider
creates a fresh non-extractable AES-GCM key; it does not fetch a sender's content key. Account
selection in the SS2 demo is explicitly labelled as a demo, not authentication. That demo shows no content; main also provides a separate local encrypted-content demo at `?demo=e2e`.
The local M9 gate retains no key; any integrating viewer must drop its key/plaintext on conceal.

### Live demonstration to capture

Run `npm run dev`, open `https://localhost:5173/?demo=ss2` in desktop Chrome and permit camera
use. With exactly one confident face and one verified built-in screen (no extended display), choose ALLOW_PEOPLE + fergie:
expect SATISFIED and demo key released. Stop before changing account or restriction. Repeat with
ALLOW_PEOPLE + mallory (NOT_ALLOWED_PERSON), DENY_PEOPLE + fergie (DENIED_PERSON), and
DENY_PEOPLE + mallory (SATISFIED). Cover the lens or introduce a second person: expect key
withheld. Stop: expect key withheld. An unsupported display check also withholds; this is expected.
Screenshots of these outcomes are additional manual evidence, not yet recorded as completed.

### Integration with current main (2026-10-25)

Merged main at `a605f6b` into the feature branch and resolved the roadmap, exports and SS2 demo
conflicts. The shared engine in `packages/core/src/evaluate.ts` remains the source of all restriction
rules, including the team's existing identity checks; the 14.2 addition rejects a missing account.
`evaluateAccess` in `decision.ts` is now only a compatibility wrapper over that engine. This avoids
replacing main's location accuracy, external-display, recording-device and viewer-total enforcement.
Fixtures use `viewerTally`, `objectScoreThreshold` and `needObjects` from the updated contracts.
The nine local M9 tests now run against that same engine. The team's existing web session and
renderer tests also pass; those demonstrate the current viewer orchestration, separately from the
new provider gate. No claim is made that the new provider gate replaces that viewer's key-gate port.

Verification after installing the exact merged lockfile (`npm ci --no-audit --no-fund`):
`npm run check` passes with 153 core tests, 47 web tests and 1 server test (201 total), all typechecks
and production build. `npm run check-links` passes. Live camera verification remains pending.

## 2026-10-04 — Task 7/8 branch evidence (not merged)

- `packages/web/src/ss1/keyGate.test.ts`: real encryption/decryption, deny and UNKNOWN refuse
  before decryption, original AAD tamper rejection, owned-buffer clearing, URL revocation,
  and late-result cancellation on conceal/disarm/re-arm (FR-09, FR-16, FR-21, FR-24, NFR-11).
- `packages/web/src/ss1/unwrap.test.ts`: RSA-wrapped key becomes non-extractable with decrypt-only
  usage and works with the allowing gate; malformed wrapped material fails (FR-15, FR-16).
- `packages/web/src/ss3/useViewerSession.test.ts`: close/revoke during fetch and close during
  unwrap cannot arm or release; notification payloads contain only control fields.
- `packages/server/src/notifications.test.ts`: authenticated HTTP plus real WebSocket routing,
  sender-only responses, recipient isolation, sensor/content rejection, wrapped-key membership
  and revocation checks, control-only audit rows (FR-14, FR-15, FR-17, FR-24, FR-25, NFR-23).
- Validation: Node 24.19.0, npm ci, npm run check (all workspace type checks, tests, production
  build), npm run check-links. The inherited TLS certificate test skips without dev certificates.
  Browser/phone demonstration, platform keystore and guaranteed memory erasure remain unverified.

## 2026-11-01 — Fergie: M8 full test set, M14 combined restrictions, SS2 camera fallback

| Scope | Evidence | Recorded result |
|---|---|---|
| M8 full test set | `npm run check` on `fergie/14.2-identity-restrictions` at `afad0eb` after a clean `npm ci`: all typechecks, 153 core, 47 web, 1 server test (201), production build | pass, 2026-11-01 |
| M14 eight types together | `packages/core/src/combined.test.ts`: every condition met allows with one SATISFIED verdict per restriction; each single failure (second face, unlisted or denied account, viewer total, location, phone in view, extended desktop, RECORD_SA refused) conceals and names exactly the unmet types | pass, automated |
| M14 uncertainty in a set | Same suite: a denied camera makes the six camera restrictions UNKNOWN and conceals; location unavailable alone conceals; `unmet` follows RESTRICTION_TYPES order | pass, automated |
| M14 VIEW_TOGETHER | Same suite: nine types defined; VIEW_TOGETHER in an otherwise satisfied set conceals with NOT_IMPLEMENTED | pass, automated; not implemented (needs face recognition, open item 3) |
| SS2 camera fallback (open item 9) | `packages/web/src/ss2/cameraSelect.test.ts`: busy default camera falls back to the next input by deviceId; refused consent is never retried (FR-06); back/rear/environment cameras skipped (FR-04); nothing opens → original error, SS2 reports `absent` (FR-05) | pass, automated; live check on Brian's laptop pending |
| Integration checks | `npm run check` on `fergie/m14-combined-tests-camera-fallback` (rebased on `main` at `d854e28`, after PR #10 and #12 merged): all typechecks, 167 core tests, 116 web tests, 36 server tests (1 skipped: TLS test without dev certificates), web production build | pass, 2026-11-01 |

Not yet shown: the M11 live camera demonstration (content opening and concealing with a real
webcam) and the camera fallback on a laptop with a virtual default camera.

## 2026-11-08 — Fergie: M11 content opens and conceals, M14 all nine restriction types

`packages/web/src/ss3/contentOpensAndConceals.test.ts` drives the real parts end to end: the package is
encrypted with AES-256-GCM, `useViewerSession` runs the shared engine and SS1's real key gate
(`ss1/keyGate.ts`), and the test reads back what the recipient can see. Only the sensor readings are
scripted (`ScriptedAssessor`) and the server is a fake that returns the content key.

| Scope | Evidence | Recorded result |
|---|---|---|
| M11 opens when permitted (FR-16, FR-20) | Every condition met: the gate decrypts and the shown content equals the original | pass, automated |
| M11 conceals when conditions fail (FR-23, NFR-11) | Open, then a second person, no face, camera denied, camera stale, outside the location, location unavailable, a phone in view, an external display: each hides the content, revokes its URL, and the content reopens when the condition returns | pass, automated (8 cases) |
| M11 never opens (FR-19, FR-21) | An account not on the allow list never gets a URL; a failing first reading requests no key and decrypts nothing | pass, automated |
| M11 walk-through | open → second person → alone → leave location → return → external display gives shown, hidden, shown, hidden, shown, hidden; every URL revoked; key fetched once | pass, automated |
| M14 nine types through the viewer | NUM_VIEWERS, MAX_VIEWERS, ALLOW_PEOPLE, DENY_PEOPLE, ALLOWED_LOCATION, NO_EXT_RECORDING, NO_EXT_DISPLAY, RECORD_SA: each shown while met and hidden as soon as it fails, with only that type unmet; denied account and refused RECORD_SA consent never shown | pass, automated |
| M14 VIEW_TOGETHER | Never shown; verdict UNSATISFIED NOT_IMPLEMENTED (needs face recognition, open item 3) | pass, automated; not implemented |
| Integration checks | `npm run check`: all typechecks, 167 core, 139 web, 36 server tests (1 skipped: TLS test without dev certificates), production build | pass, 2026-11-08 |

### M14 status by restriction type

| Type | Evaluation (`core/src/evaluate.ts`) | Automated tests | Status |
|---|---|---|---|
| NUM_VIEWERS | faces ≤ max; no face or camera problem → UNKNOWN | `evaluate.test.ts`, `combined.test.ts`, `contentOpensAndConceals.test.ts` | implemented |
| MAX_VIEWERS | running viewer total ≤ max | same | implemented |
| ALLOW_PEOPLE | account listed and exactly one confident face | same, `decision.test.ts` | implemented |
| DENY_PEOPLE | account not listed and exactly one confident face | same, `decision.test.ts` | implemented |
| VIEW_TOGETHER | always UNSATISFIED NOT_IMPLEMENTED | same | not implemented: needs face recognition; sponsor decision pending |
| ALLOWED_LOCATION | inside the circle including GPS accuracy; unknown → UNKNOWN | same | implemented |
| NO_EXT_RECORDING | no phone detected with confidence | same | implemented |
| NO_EXT_DISPLAY | not extended and a single built-in screen; otherwise UNKNOWN | same | implemented (UNKNOWN on Android, open item 1) |
| RECORD_SA | consent given and a frame captured | same | implemented in the engine; see note |

Note for the team: `useViewerSession.ts` asks SS2 for `keepFrame: false`, so in a live session the
real assessor never supplies a frame and a package with RECORD_SA stays hidden. The engine and the
scripted test are correct; turning RECORD_SA on in the live viewer needs the viewer to request a
frame when the set contains RECORD_SA and consent was given.

Not yet shown: the live camera demonstration of these cases on a laptop or phone.
