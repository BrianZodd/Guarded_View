# Guarded View — Requirement Test Record (M5)

Every requirement in the SRS (Module 8, Group 4, July 18 2026), the subsystem that owns it, how it is
verified, and the recorded result. M5 (Fri 27 Nov 2026) is complete when every row has a result.
Verification methods: **T** test (automated, name the test), **D** demonstration (name the demo step),
**M** measurement (name the harness run and the number), **I** inspection (name the file or document).

Fill in as work lands; do not wait for November. Tag the commit or test that provides the evidence.

A result is **pass** only where a named test or a stated inspection proves the requirement as worded,
**partial** with the exact reason where it does not, and empty where nothing has been run. Every human
measurement and every run that needs a phone, a real camera or a second physical device is empty or partial
until someone has done it. Results dated 2026-11-15 come from one run of the whole suite at `68e566c` on
`brian/1.5.2-integration`: core 249, web 323 and server 82 tests (`GV_TEST_CA` set, so the TLS test ran; no
skips), typecheck and production build passing. `scripts/` has 5 tests that `npm test` does not run; they
pass too. Test names below are given in full and exist verbatim in the test files.

## Functional requirements

| ID | Requirement (short) | Priority | Owner | Method | Evidence | Result |
|---|---|---|---|---|---|---|
| FR-01 | Display to the recipient the reason a viewing request was denied | High | SS4 | T | `web/src/ui/Viewer.test.ts`: "FR-23, claim 1 step 4: a second face conceals, says why, and asks the sender on its own", "FR-01, NFR-19: someone it was not sent to, and a withdrawn package, are refused before any camera use", "FR-01, NFR-19: every reason the engine can give is shown in its own plain sentence" (all 17 reason codes in `core/src/decision.ts` except OK, each through `overlayLines` with its restriction, each a distinct sentence with no code names); `core/src/evaluate.test.ts`: "FR-01, patent 726: unmet lists UNSATISFIED and UNKNOWN types in RESTRICTION_TYPES order, whatever the set order" | pass (2026-11-21, Amaurys): every reason code reaches the screen in its own sentence. No phone run yet |
| FR-02 | Show the sender a summary of restrictions before sending | High | SS4 | T | `web/src/ui/Compose.test.ts`: "NFR-18, FR-02, FR-11, FR-12: content, recipients, restrictions and summary in exactly four steps" (the review step shows the title, the photo and each restriction in the recipient's wording before Send); `web/src/ui/Inbox.test.ts`: "FR-02: received and sent are listed apart, with the sender and the restrictions in plain words" | pass (2026-11-15) |
| FR-03 | Indicate to the recipient that surroundings are being assessed while displayed | Medium | SS4 | T | `web/src/ui/Viewer.test.ts`: "FR-16, FR-20: one viewer in view: the key is fetched only after the allowing decision, then the photo shows" asserts "Checking your surroundings" is on screen while the photo shows | pass (2026-11-15) |
| FR-04 | Obtain image data from the front camera solely to evaluate restrictions | High | SS2 | T, I | `web/src/ss2/cameraSelect.test.ts`: "FR-04: uses the default front camera when it opens, without listing devices", "FR-04: inputs labelled back, rear or environment are never opened", "FR-04: a stream that reports facingMode environment is stopped and skipped"; inspection: no `fetch`, `WebSocket` or beacon call in `web/src/ss2/`, one pass per tick (NFR-23, NFR-24) | partial (2026-11-15): front-camera choice and fallback are proved with fake streams, and the "solely" half is by inspection. No real camera has run in the integrated app (the 2026-10-04 laptop webcam run was `?demo=e2e`, before this branch) |
| FR-05 | Detect an absent, obstructed or unresponsive sensor and report it to the decision process | High | SS2 | T, D | `web/src/ss2/cameraSelect.test.ts`: "FR-05, FR-21: when no camera opens, the original error is thrown so SS2 still reports absent"; `web/src/ss2/browserAssessor.test.ts`: "NFR-21: no usable camera means objects are unavailable, not an empty ok list"; `web/src/ss3/useViewerSession.test.ts`: "NFR-09: an assessment that stops returning results conceals". Live: `?demo=e2e` on the laptop, 2026-10-04: Chrome's default camera ("Camera Share") failed to start, SS2 reported `absent` and the content stayed concealed; the blocked camera reported `denied`. Live in the integrated app, 2026-11-14: camera denied, recipient stayed concealed | partial (2026-11-15): absent, denied and stale shown live on the desktop (stale: Chrome stops sending frames to a background window). A finger over the lens concealed through NO_FACE, not `obstructed`: light through the finger keeps the mean brightness above `OBSTRUCTED_LUMA` (20). Since 2026-11-22 (`web/src/ss2/lens.ts`) a flat frame (luma spread under 6) below mean 110 also counts as `obstructed`; `web/src/ss2/lens.test.ts`: "FR-05: a finger with light through it (even reddish frame, mean above 20) is obstructed", "a bright blank wall is flat but not covered"; `web/src/ss2/browserAssessor.test.ts`: "FR-05: a finger over the lens with light through it reports obstructed and runs no face detection". Proved on synthetic frames only; the finger case has not been re-run live with the new check. Fail closed either way; no phone |
| FR-06 | Obtain consent through the platform permission mechanism before any sensor use | High | SS2/SS4 | T, D | `web/src/ui/Viewer.test.ts`: "FR-06, NFR-05: nothing starts before the recipient reads the explanation and agrees", "FR-22, NFR-22: under NO_EXT_DISPLAY the Start button itself asks for the screen list, and a refusal is said in plain words"; `web/src/ss2/cameraSelect.test.ts`: "FR-06: refused consent is thrown at once and never retried on another camera", "FR-06: a refusal during the fallback stops the search"; `web/src/ss2/display.test.ts`: "NFR-21: a tick never prompts, so the prompt state leaves screens unset" | partial (2026-11-15): the in-app step comes before any sensor starts, and the browser's camera denial was seen live on 2026-11-14. The browser's own prompts for location and for the Window Management permission have not been seen; no phone |
| FR-07 | Hold decryption keys in the platform's secure storage | High | SS1 | T, I | `web/src/ss1/keystore.test.ts`: "FR-14, NFR-11: concurrent tabs and reloads retain the same non-extractable identity", "NFR-11: storage failure rejects instead of returning an ephemeral identity"; `web/src/ss1/unwrap.test.ts`: "FR-15, FR-16: wrapped key becomes non-extractable and decrypts only through an allowing gate"; the `nova:` marker in `web/src/ss1/keystore.ts` | partial (2026-11-15): device keys and the unwrapped content key are non-extractable and the browser stores them, but browser storage is not a hardware keystore and clearing site data loses the identity. Nothing here proves a platform secure element |
| FR-08 | Transmit content only in encrypted form | High | SS1 | T, I | `web/src/ui/packageBinder.test.ts`: "FR-08, FR-10, FR-15: every recipient unwraps their own copy of the key and reads the content", "NFR-11: the package holds no plaintext and no key in the clear, only ciphertext and wrapped copies"; `server/src/routes.test.ts`: "FR-08, NFR-11: a package is stored as ciphertext and comes back to its recipient without any wrapped key"; `web/src/api.http.test.ts`: "FR-08: refuses a server that is not HTTPS, except this machine itself"; `server/src/gateway.test.ts`: "FR-08: in TLS mode the gateway speaks only HTTPS (TLS 1.2 or newer, certificate verified) and still checks tokens" (runs only where a dev certificate exists; skipped in CI); inspection: `web/src/api.ts` `send(pkg: ProtectedPackage)` is the only upload | pass (2026-11-15). TLS between a phone and the laptop server has not been run |
| FR-09 | Bind restrictions to content so neither can be substituted independently | High | SS1 | T | `core/src/crypto.test.ts`: "rejects changed viewing restrictions (FR-09)", "rejects ciphertext moved to a different package ID (FR-09)"; `web/src/ui/packageBinder.test.ts`: "FR-09: changing the restrictions or moving the ciphertext to another package id makes it unreadable"; `server/src/routes.test.ts`: "FR-09: restrictions that do not match their digest are refused, so a swapped set never gets stored"; `web/src/ss1/keyGate.test.ts`: "FR-09, FR-16: ALLOW decrypts original AAD; conceal revokes URL and clears the owned bytes" | pass (2026-11-15) |
| FR-10 | Encrypt on the sender's device before content leaves it | High | SS1 | T, I | `web/src/ui/packageBinder.test.ts`: "FR-10: sealing the same composition twice returns the one package, so a retry reuses its id"; `web/src/ss3/localKeyGate.test.ts`: "FR-10, NFR-11: sealing zeroes the caller plaintext and the package carries only ciphertext"; `server/src/sendFlow.test.ts`: "M10, FR-08, FR-09, FR-12, FR-15: linked, sealed and uploaded on the sender, opened by each recipient and nobody else"; inspection: `web/src/api.ts` `send` takes only a sealed `ProtectedPackage`. Live 2026-11-14: a photo composed and sent | pass (2026-11-15) |
| FR-11 | Sender can attach one or more restrictions before sending | High | SS3/SS4 | T | `core/src/restrictions.test.ts`; `web/src/ui/restrictionForm.test.ts`: "FR-11: every switch on builds a set that the recipient-side validator accepts unchanged"; `server/src/routes.test.ts`: "FR-11: an invalid restriction set is refused with the shared validator’s reason" | pass (2026-11-15) |
| FR-12 | Sender can specify which recipients may open content | High | SS4/SS1 | T | `server/src/routes.test.ts`: "FR-12: a recipient who is not a registered account is refused, and nothing is stored"; `web/src/ui/identityLinker.test.ts`: "FR-12: resolves each recipient, in order, to a key that can only wrap"; `server/src/sendFlow.test.ts`: "M10, FR-08, FR-09, FR-12, FR-15: linked, sealed and uploaded on the sender, opened by each recipient and nobody else"; `web/src/ui/Inbox.test.ts`: "FR-12, M4: a package sent while the inbox is open appears without leaving the screen" | pass (2026-11-15). Registration is open, and one account can fill another's 64 live inbox slots (`server/src/storage.test.ts`: "FR-12: a recipient holds a bounded number of live packages, and withdrawing one frees a place") |
| FR-13 | Sender can reuse a restriction set from an earlier send | Low | SS4 | T | `web/src/ui/presets.test.ts`: "FR-13: saved sets persist under gv.presets, and saving a name again replaces it", "keeps only the newest ten saved sets"; `web/src/ui/restrictionForm.test.ts`: "FR-13: a saved set loads back into the same switches and values"; `web/src/ui/Compose.test.ts`: "FR-13: one button per earlier send copies its restrictions into step 3", "FR-13: own sends only, newest first, one per distinct set, at most five", "FR-13: without an inbox to read, step 3 is unchanged" | pass (2026-11-21, Amaurys): step 3 offers "Same as" buttons for the sender's five newest distinct earlier sets, read from the inbox, besides the saved presets |
| FR-14 | Verify identity before releasing any key | High | SS1 broker | T | `server/src/gateway.test.ts`: "FR-14: every protected route refuses a request with no token (401, WWW-Authenticate: Bearer)", "FR-14: challenge, signed nonce and token open the gate to a protected route", "FR-14: a signed nonce works once; replaying it is refused", "FR-14: a signature from a key other than the registered one is refused", "FR-14: an expired token is refused with 401"; `web/src/api.http.test.ts`: "FR-14: login signs the server nonce, and later calls carry the token"; `web/src/ss1/deviceIdentity.test.ts`: "FR-14: failed registration/sign-in is not remembered; retry login recovers using the same keys". Live 2026-11-14: two accounts registered, sign-in survived a reload | pass (2026-11-15). Session expiry against a real expired token was not run live |
| FR-15 | Refuse to release a key to any party the sender did not name | High | SS1 broker | T | `server/src/integration.test.ts`: "WBS 12.7, claim 1 step 4, FR-15, FR-25: refusal, permit request, sender answer, key release and reading, end to end" (the sender's own key request is refused NOT_RECIPIENT), "WBS 12.7, FR-24, FR-17: revocation stops key release, events and answers, and the audit log records the whole exchange" (an outsider is refused NOT_RECIPIENT); `server/src/routes.test.ts`: "FR-15: only the sender and the named recipients can read a package (403); an unknown id is 404"; `web/src/api.http.test.ts`: "FR-15: requestKey returns the wrapped key, treats a 403 refusal as an answer, and fails on anything else" | pass (2026-11-15) |
| FR-16 | Decrypt only into recipient device memory | High | SS1 | T, I | `web/src/ss1/keyGate.test.ts`: "FR-09, FR-16: ALLOW decrypts original AAD; conceal revokes URL and clears the owned bytes", "FR-16, FR-21: unarmed, denied and UNKNOWN decisions cannot decrypt"; `web/src/ss3/contentOpensAndConceals.test.ts`: "FR-16, FR-20: with every condition met the real gate decrypts and the recipient sees the content"; `web/src/ss3/useViewerSession.test.ts`: "contract 1 (FR-16, FR-23, NFR-11): leaving VISIBLE conceals and drops the object URL before the state change is observable", "contract 4 (FR-16, NFR-11): unmounting while VISIBLE conceals and disarms the gate"; `web/src/ss3/SecureRenderer.test.tsx`: "FR-20, FR-16: the content element exists only in VISIBLE with an object URL", "FR-16, NFR-11: nothing left in the DOM carries the old object URL after concealing" | partial (2026-11-15): the real SS1 gate is the default and the path is proved through it (it was SS3's port in 2026-09-20). Plaintext sits in a browser Blob behind an object URL that is revoked on conceal, and the one buffer the gate owns is zeroed. JavaScript cannot wipe the browser's own copies (`nova:` marker in `web/src/ss1/keyGate.ts`), and no real browser's memory or disk has been inspected |
| FR-17 | Record time, requesting party and outcome of every key release request | Medium | SS3/server | T | `server/src/integration.test.ts`: "WBS 12.7, FR-24, FR-17: revocation stops key release, events and answers, and the audit log records the whole exchange"; `server/src/routes.test.ts`: "FR-17, NFR-12: the sender reads every row on their own packages, a recipient only their own actions, nobody else’s data"; `server/src/clientE2E.test.ts`: "FR-15, FR-17, FR-24, FR-25, NFR-12: send, key release, refusal, permit and revoke through the real client, and the audit shows them"; `server/src/storage.test.ts`: "FR-17: repeats of one action by one party share a row; a different party or a later minute gets its own"; `web/src/ss3/audit.test.ts`: "FR-17, NFR-12: four ticks with two state changes send two events". Live 2026-11-14: the activity view listed each step | partial (2026-11-15): every key release and refusal is written with time, party and outcome and the sender can read them. Repeats of the same action by the same party within 60 s (`AUDIT_COALESCE_MS`) share one row, so a burst of identical requests is one record, not each request |
| FR-18 | Assess surroundings on the recipient's own device before display | High | SS2 | T | `web/src/ss3/useViewerSession.test.ts`: "contract 2 (FR-20, patent col. 4 ll. 19-22): no key is fetched and no gate armed before the first allowing decision"; `web/src/ss3/contentOpensAndConceals.test.ts`: "FR-21, contract 2: if the first reading fails, no key is requested and nothing is decrypted"; `web/src/ss2/browserAssessor.test.ts`: "FR-18: needObjects puts a detected cell phone into the assessment", "FR-18: needDisplay carries the screens from assessDisplay"; `web/src/ss2/objectDetector.test.ts`: "FR-18: a cell phone above the threshold appears as label and score only"; `web/src/ss2/display.test.ts`: "FR-18: one internal screen is reported with isInternal" | partial (2026-11-15): the ordering and the wiring are proved with scripted and stubbed sensors. A real camera, the phone detector and the screen list have not run in the integrated app |
| FR-19 | Determine whether anyone other than the recipient can view the screen | High | SS2/SS3 | T | `core/src/evaluate.test.ts`: "FR-19, FR-23: two faces under NUM_VIEWERS max 1 is TOO_MANY_FACES", "FR-19: ALLOW_PEOPLE with the viewer in the list but a second, unidentified face is TOO_MANY_FACES", "FR-19: a person joining pushes the running total over the maximum on this tick"; `server/src/routes.test.ts`: "FR-19, FR-17: a recipient’s viewer total only rises, is kept per recipient, and survives into the next read"; `web/src/ss3/useViewerSession.test.ts`: "patent (2), FR-19: the running viewer total is reported to the server only when it rises" | partial (2026-11-15): the decision half passes, a second face in the assessment is refused. Live on the laptop webcam through the whole pipeline (`?demo=e2e`, 2026-10-04): one face showed the photo, a second face (a photo held up on a phone) counted 2 and concealed; screenshots in the ED2 folder, `Weekly Reports/Screenshots/2026-10-04/`. No face count in the integrated app and none on a phone |
| FR-20 | Display only when every restriction is satisfied | High | SS3 | T | `core/src/evaluate.test.ts`: "FR-20, claim 1 step 5(i): allows only when every verdict is SATISFIED", "FR-20, claim 9: NO_EXT_RECORDING with no recording device in view is satisfied", "FR-20, claim 10: NO_EXT_DISPLAY with one built-in screen and no extended desktop is satisfied", "FR-20, FR-23: one unmet restriction among many withholds display"; `core/src/viewerMachine.test.ts`: "FR-20: VISIBLE is reachable only through an allowing decision" | pass (2026-09-13), engine and state machine; the suite passed again 2026-11-15 |
| FR-21 | Withhold when the assessment does not reach a confident result | High | SS3 | T | `core/src/evaluate.test.ts`: "FR-21, col. 8 ll. 5-16: no face in frame is not a viewing attempt, so UNKNOWN NO_FACE", "FR-21: a face below the score threshold is not a confident result and does not count", "FR-21: ALLOWED_LOCATION whose accuracy circle straddles the fence is UNKNOWN", "FR-21, NFR-21: an UNKNOWN verdict alone withholds display" | pass (2026-09-13); the suite passed again 2026-11-15 |
| FR-22 | Repeat the assessment at a fixed interval while displayed | High | SS3 | T | `web/src/ss3/useViewerSession.test.ts`: "FR-22, NFR-02: the assessment repeats every 2000 ms, inside the 3000 ms ceiling" (no tick before 1999 ms, four assessments over three intervals) | pass (2026-09-20); the suite passed again 2026-11-15 |
| FR-23 | Conceal when a restriction stops being satisfied | High | SS3 | T | `core/src/viewerMachine.test.ts`: "FR-23: a disallowing decision never leaves or produces VISIBLE", "M3 SS3 demo (FR-20, FR-23, NFR-14): faces 1, 1, 2, 1 -> CONCEALED → VISIBLE → VISIBLE → CONCEALED → VISIBLE"; `web/src/ss3/useViewerSession.test.ts`: "contract 1 (FR-16, FR-23, NFR-11): leaving VISIBLE conceals and drops the object URL before the state change is observable"; `web/src/ss3/contentOpensAndConceals.test.ts`: "FR-23, NFR-11: open, then ${what}: content conceals, its URL is revoked, then it reopens when conditions return" (eight conditions, through SS1's real gate); `web/src/ss3/SecureRenderer.test.tsx`: "FR-23, NFR-11: VISIBLE -> CONCEALED removes the image on that same render", "FR-23: a hidden page removes the content and conceals the session", "FR-23: losing window focus removes the content until focus returns" | pass (2026-09-20, SS3's port); the suite passed again 2026-11-15 and `contentOpensAndConceals.test.ts` now runs the same cases through SS1's gate |
| FR-24 | Sender can revoke access to delivered content | High | SS1 broker/SS3 | T, D | `server/src/routes.test.ts`: "FR-24: the sender revokes; the recipient’s device is told at once, the package reads revoked, and the audit log records it", "FR-24: only the sender can revoke (403), an unknown package is 404, and revoking twice changes nothing"; `server/src/integration.test.ts`: "WBS 12.7, FR-24, FR-17: revocation stops key release, events and answers, and the audit log records the whole exchange"; `web/src/ui/Inbox.test.ts`: "FR-24: withdrawing takes a second, confirming press, then shows on both sides"; `web/src/ui/Viewer.test.ts`: "FR-24: withdrawing while the photo is on screen conceals it at once", "FR-24, NFR-22: while the push link is down what is open stays under the local checks, the screen says so, and a withdrawal lands when the link returns". Live 2026-11-14: the sender withdrew and the recipient concealed at once | partial (2026-11-15): the sender can revoke, the server stops key release and tells a connected device, and the viewer conceals. On a device whose connection is down, open content stays under the on-device checks and the withdrawal lands when the connection returns (named in the last test above) |
| FR-25 | Notify the sender when a viewing attempt is refused | Medium | SS4/server | T, D | `core/src/viewerMachine.test.ts`: "FR-25, claim 1 steps 4-5: a whole session requests on each new refusal and displays after removal"; `web/src/ss3/useViewerSession.test.ts`: "contract 5 (FR-25, claim 1 step 4): the refusal and the permit request go out once per refusal", "FR-25, patent 728: the permit request carries the summary of the assessment that refused, and no frame without RECORD_SA"; `web/src/ui/Viewer.test.ts`: "FR-23, claim 1 step 4: a second face conceals, says why, and asks the sender on its own"; `server/src/notifications.test.ts`: "FR-25, FR-14, NFR-23: control events route only to the sender; permits only to the named recipient"; `server/src/integration.test.ts`: "WBS 12.7, claim 1 step 4, FR-15, FR-25: refusal, permit request, sender answer, key release and reading, end to end"; `server/src/storage.test.ts`: "FR-25: open permit requests do not depend on the newest-500 audit window, and an answer or withdrawal closes them"; `web/src/ui/pendingRequests.test.ts`: "FR-25: a request the server no longer lists as open (answered or withdrawn elsewhere) leaves the list". Live 2026-11-14, two origins: the permit request reached the sender automatically | pass (2026-11-15). A request that arrives while the sender is offline is rebuilt from the audit log without its summary or picture; no phone and no second physical device |

## Non-functional requirements

| ID | Requirement (short) | Priority | Owner | Method | Evidence | Result |
|---|---|---|---|---|---|---|
| NFR-01 | Access decision within 2 s for ≥ 95% of requests | High | SS3/SS2 | M | Instrument: `?demo=measure` (`web/src/ss3/Measure.tsx`) records decision latency per tick on the device; export the JSON and paste its text here. Arithmetic and instrument wiring: `core/src/evaluate.test.ts`: "NFR-01 instrumentation: latencyMs is now minus startedAt and at is now"; `web/src/ss3/Measure.test.tsx`. Run 2026-11-21 (Amaurys, WBS 15.3): Windows laptop 960QFG with its built-in webcam, Edge 157, build `e8bc038`, NUM_VIEWERS 1, calibration; exports and `npm run measure:score` output in `measurements/2026-11-21-laptop/` | measured on the laptop (2026-11-21): face detector only, 135 of 135 decisions within 2 s (100%), median 20 ms, p95 35 ms, max 63 ms; with NO_EXT_RECORDING (object detector added), 34 of 35 (97.1%), median 97 ms, the first check 4048 ms while the detectors loaded; the phone run is Stage R |
| NFR-02 | Re-assess at least every 3 s while displayed | High | SS3 | T, M | `web/src/ss3/useViewerSession.test.ts`: "FR-22, NFR-02: the assessment repeats every 2000 ms, inside the 3000 ms ceiling", "conceals when the assessment has not produced a decision within the bound, keeps ticking, and discards the late result"; `core/src/measure.test.ts`: "the core tick interval is inside the NFR-02 and NFR-10 ceilings"; TICK_MS is 2000 and the next tick is scheduled after each one finishes | pass by test (2026-09-20, rerun 2026-11-15); the measured interval on the phone, where inference time is added to it, is Stage R; instrument: `?demo=measure` (tick gap, gaps over 3000 ms); measured on the laptop 2026-11-21 (`measurements/2026-11-21-laptop/`): face detector only, 131 gaps, median 2025 ms, max 2069 ms, none over 3000 ms; with the object detector, 34 gaps, median 2105 ms, one of 6064 ms right after the 4048 ms first check, the rest at most 2158 ms |
| NFR-03 | ≤ 10% battery per hour of continuous viewing | Medium | SS2 | M | | |
| NFR-04 | Implement the access control method in the sponsor's patent | High | all | I | `CLAUDE.md` "The patented method"; sponsor review | |
| NFR-05 | Explicit consent before any camera use, per recording and consent law | High | SS4 | T | `web/src/ui/Viewer.test.ts`: "FR-06, NFR-05: nothing starts before the recipient reads the explanation and agrees", "the consent step names the extra checks, and under RECORD_SA must be answered first", "NFR-05, FR-25: before the camera starts, the recipient is told what an unlock request tells the sender" | partial (2026-11-21): the in-app consent step comes before any camera use, the `RECORD_SA` question must be answered either way, and since the WBS 15.6 review it also says that an unlock request tells the sender the rule not met, the face count and, under a location rule, the location. Nobody has reviewed the wording against recording and consent law |
| NFR-06 | Operate within host platform sensor and permission limits | High | SS2 | T | `web/src/ss2/display.test.ts`: "NFR-21: API missing (Android Chrome) leaves screens unset", "NFR-21: permission denied leaves screens unset and says denied"; `web/src/ss2/cameraSelect.test.ts`: "FR-06: refused consent is thrown at once and never retried on another camera"; `web/src/ss2/location.test.ts`: "NFR-09: a request that never settles gives up after the bound, and a late fix is ignored" | partial (2026-11-15): a missing API, a denial or a hang conceals and is never retried against the user's refusal (tests). Not run on a phone or on Android Chrome; the Window Management prompt has not been seen |
| NFR-07 | False accept (unauthorized viewer present, access granted) ≤ 1% of assessments | High | SS2/SS3 | M | Engine half, synthetic assessments only: `core/src/harness.test.ts` ("NFR-07: a refused situation the engine allows must carry a documented threshold gap", "NFR-07, NFR-08: the replay counts the two documented threshold gaps; NFR-07 only over unauthorized-viewer cases"); `web/src/ss3/measureReport.test.ts`: "NFR-07: nobody ticks do not dilute the unauthorized-viewer false-accept rate". Measured rate: `?demo=measure`, labelled trials. Two pooling rules exist: the measure screen counts only refusal situations with an unauthorized viewer present (the rest per situation), `scripts/christopher/score-trials.mjs` counts every trial expected to be denied; which one goes in this record is Brian's call (ROADMAP, Open items) | |
| NFR-08 | False reject (legitimate situation refused) ≤ 5% of assessments | Medium | SS2/SS3 | M | Engine half, synthetic assessments only: `core/src/harness.test.ts`; `core/src/measure.test.ts`: "NFR-08: UNKNOWN and an errored tick in a legitimate situation are false rejects". Measured rate: `?demo=measure`, labelled trials | |
| NFR-09 | Conceal displayed content if the assessment stops returning results | High | SS3 | T | `web/src/ss3/useViewerSession.test.ts`: "NFR-09: an assessment that stops returning results conceals" (a stale camera while VISIBLE), "conceals when the assessment has not produced a decision within the bound, keeps ticking, and discards the late result" (a check that never finishes, bound 3000 ms), "contract 4 (FR-21, NFR-21): a throw inside a tick conceals"; `core/src/evaluate.test.ts`: "NFR-09, NFR-21: camera %s is UNKNOWN CAMERA_UNAVAILABLE for every camera-based type"; `web/src/ss2/location.test.ts`: "NFR-09: a request that never settles gives up after the bound, and a late fix is ignored". Open: the 3000 ms bound against the SRS wording (ROADMAP, Open items; `DECISIONS.md` 2026-11-14) | pass (2026-09-20, rerun 2026-11-15) |
| NFR-10 | Restore display within 5 s of the assessment returning to satisfied | Medium | SS3 | T, M | `web/src/ss3/useViewerSession.test.ts`: "FR-20, FR-23, NFR-14: the M3 demo through the hook, faces 1 1 2 1 gives CONCEALED VISIBLE VISIBLE CONCEALED VISIBLE" restores on the very next tick, 2 s; `core/src/harness.test.ts`: "NFR-10, logic only: display returns on the first tick after the situation clears, inside 5000 ms"; instrument: `?demo=measure` (marked return to VISIBLE, which excludes key release and render) | partial (2026-09-20): the logic restores within one tick; the measured time on the phone is Stage R; the 2026-11-21 laptop run marked no change, so it recorded no restore time |
| NFR-11 | Content encrypted at every point outside authorized recipient memory | High | SS1 | T, I | `web/src/ui/packageBinder.test.ts`: "NFR-11: the package holds no plaintext and no key in the clear, only ciphertext and wrapped copies"; `server/src/routes.test.ts`: "FR-08, NFR-11: a package is stored as ciphertext and comes back to its recipient without any wrapped key"; `web/src/ss1/keyGate.test.ts`: "NFR-11: extractable keys are rejected and disarm prevents reuse"; `web/src/ss3/useViewerSession.test.ts`: "contract 1, contract 3 (FR-23, NFR-11): a permit arriving mid-release conceals and the old release is discarded", "NFR-11: a page hidden from the start never fetches the key or releases"; `web/src/ss3/SecureRenderer.test.tsx`: "FR-16, NFR-11: nothing left in the DOM carries the old object URL after concealing"; `web/src/api.http.test.ts`: "FR-14, NFR-11: the token stays in memory and nothing is written to browser storage" | partial (2026-11-15): through the real SS1 gate, content is ciphertext when it leaves the sender and on the server, and plaintext exists only behind the recipient's object URL. Not run: `npm run demo` over TLS on the LAN, and the browser's own memory handling |
| NFR-12 | Retain a record of every access decision with requesting party and outcome | Medium | SS3 | T | `web/src/ss3/audit.test.ts`: "NFR-12: keeps a record of every decision, capped at the most recent 500", "NFR-12: the in-memory record survives a failed send"; `server/src/routes.test.ts`: "FR-17, NFR-12: the sender reads every row on their own packages, a recipient only their own actions, nobody else’s data"; `server/src/clientE2E.test.ts`: "FR-15, FR-17, FR-24, FR-25, NFR-12: send, key release, refusal, permit and revoke through the real client, and the audit shows them" | partial (2026-11-15): every decision is recorded on the device (the most recent 500, in memory), and the server stores state changes, refusals and key releases, not each 2 s tick; repeats of one action by one party within 60 s share a row |
| NFR-13 | The assessment component cannot reach decrypted content | High | SS2/SS3 | I | `core/src/assessment.ts`: the assessor's request "receives no content and no keys" and the assessment has no content field; every module in `web/src/ss2/` except `AssessorDemo.tsx` imports only types from core, and `browserAssessor.ts` imports nothing from `ss1/` or `ss3/`. `AssessorDemo.tsx` (`?demo=ss2`) imports `createKeyReleaseGate` for its demo key status and handles no content | pass, inspection (2026-11-15) |
| NFR-14 | Assessment and cryptography separable without modifying the other | Medium | all | T, I | `core/src/fakes.test.ts`: "replays assessments in order and repeats the last one (NFR-14 seam)"; `web/src/ss3/contentOpensAndConceals.test.ts`: "FR-16, FR-20: with every condition met the real gate decrypts and the recipient sees the content" (scripted assessor, real gate); `web/src/ss3/useViewerSession.test.ts`: "FR-21, invariant 2: with no key gate installed the session never displays content" (the assessor seam with no gate installed) | pass (2026-11-15): each side was swapped in tests with the other unchanged |
| NFR-15 | Documentation sufficient for a new team to build and run from source | Medium | all | I | `README.md`, `DEMO.md`; nobody outside the team has followed them from a clean machine | |
| NFR-16 | Operate on at least one mobile platform and one desktop browser | High | SS4 | D | Live 2026-11-14: the integrated app in two browser origins on one laptop against the real server | partial (2026-11-14): a desktop browser run live; no mobile platform has run the integrated app |
| NFR-17 | Platform-specific code ≤ 20% of the codebase | Low | all | M | line count `packages/web` vs total: `npm run measure:size` prints the number and the rule. Run 2026-11-15 at `68e566c`. Rule: "git ls-files packages, extensions ts tsx js mjs css html, lines = newline count." Output: web share, all lines: 11796 / 18521 = 63.7%; web share, excluding tests: 6699 / 9605 = 69.7%; "Target: <= 20%" | measured 2026-11-15: 63.7% of all lines, 69.7% excluding tests, against the 20% target |
| NFR-18 | Protect and send in ≤ 4 steps | High | SS4 | T | `web/src/ui/Compose.test.ts`: "NFR-18, FR-02, FR-11, FR-12: content, recipients, restrictions and summary in exactly four steps" (four steps, Send on the fourth) | pass (2026-11-15) |
| NFR-19 | Refusal reasons in language assuming no technical knowledge | High | SS4 | T, I | `core/src/describe.ts` and `core/src/describe.test.ts`; `web/src/api.http.test.ts`: "NFR-19: each refusal is reported in plain words", "NFR-19: refusals on the recipient and sender calls are in plain words"; `web/src/ui/Compose.test.ts`: "NFR-19: every checkbox and field in the compose steps is tied to its visible label" | partial (2026-11-15): the sentences were written without technical vocabulary and the tests pin them. No non-technical reader has tried them |
| NFR-20 | First-time recipient can open permitted content without external instruction | Medium | SS4 | D | | |
| NFR-21 | Conceal whenever the state of the surroundings cannot be determined | High | SS3 | T | `core/src/evaluate.test.ts`: "NFR-21: camera permission denied is UNKNOWN CAMERA_DENIED", "NFR-09, NFR-21: camera %s is UNKNOWN CAMERA_UNAVAILABLE for every camera-based type", "NFR-21: ALLOWED_LOCATION with a non-finite coordinate is UNKNOWN LOCATION_UNAVAILABLE", "NFR-21: NO_EXT_RECORDING without an object check, or with the detector unavailable, is UNKNOWN", "NFR-21, claim 10: a lone screen that is not the built-in panel could be a projector, so UNKNOWN", "NFR-21: NO_EXT_DISPLAY without screen details, unsupported, denied or not assessed is UNKNOWN DISPLAY_UNKNOWN", "NFR-21, claim 11: RECORD_SA with consent but no captured frame, or a camera that is not usable, is UNKNOWN"; `web/src/ss2/objectDetector.test.ts`: "NFR-21: a load failure is unavailable, never an empty ok list" | pass (2026-09-13); the suite passed again 2026-11-15 |
| NFR-22 | Conceal when offline and a check cannot be performed locally | High | SS3 | T | `core/src/evaluate.test.ts`: "NFR-22: every check runs locally, so being offline changes no verdict" (all nine types, four assessments, online vs offline decisions identical); `web/src/ss3/useViewerSession.test.ts`: "NFR-22: an offline device sends no permit request and stays concealed"; `web/src/ui/Viewer.test.ts`: "FR-24, NFR-22: while the push link is down what is open stays under the local checks, the screen says so, and a withdrawal lands when the link returns" | pass (2026-09-13, rerun 2026-11-15): no check needs the network, so offline never skips a check |
| NFR-23 | Process all camera data on device; never transmit it | High | SS2 | T, I | Inspection: no `fetch`, `WebSocket` or beacon call in `web/src/ss2/`. `core/src/evaluate.test.ts`: "NFR-23: carries counts, top score, location and display, never boxes, object labels or a frame"; `web/src/ss3/useViewerSession.test.ts`: "NFR-23: a package without RECORD_SA sends no frame even if the assessment holds one and consent was given"; `server/src/permitFlow.test.ts`: "NFR-23: the other event kinds stay control-only, summary and frame included", "NFR-23: a frame must be a small JPEG: the cap is 32 KiB, and bytes that are not a JPEG are refused"; `web/src/ss1/sourceRequests.test.ts`: "NFR-23: only a well-formed summary and a small JPEG are accepted; a frame needs its summary; other fields are refused"; `web/src/api.http.test.ts`: "patent 728, NFR-23: a permit request reaches the sender with its summary and its one frame, and only well-formed ones" | partial (2026-11-15): all camera processing is on the device and the permit request's summary holds counts, a top score, location and screen state only. The requirement says "never transmit", but under `RECORD_SA` with the recipient's consent one JPEG (160 px wide, at most 32 KiB) goes to the sender in the one permit request and the server relays it without storing it (patent claim 11, `CLAUDE.md` invariant 4; the decision is pending Brian's confirmation, `DECISIONS.md` 2026-11-14) |
| NFR-24 | Discard camera data immediately after each assessment; retain no images | High | SS2 | T, I | Inspection: `web/src/ss2/browserAssessor.ts` one pass per tick, probe canvas cleared, frame captured only when `keepFrame` is set. `web/src/ss3/useViewerSession.test.ts`: "NFR-24: no RECORD_SA restriction means keepFrame is false even with consent", "FR-05, FR-20: RECORD_SA with consent keeps the frame and the package can open; nothing transmits it", "FR-25: a REMOVEd RECORD_SA stops keeping the frame" | partial (2026-11-15): without `RECORD_SA` no image is kept. With it and the recipient's consent the latest frame is held in memory on the device until it goes in a permit request or the next check replaces it |
| NFR-25 | Retain access decision records no longer than 90 days | Medium | server | T | `server/src/db.test.ts`: "schema creates and audit pruning honours the 90-day retention (NFR-25)"; `server/src/index.ts` and `scripts/demo.mjs` call `pruneAudit` at start | pass (2026-09-06, rerun 2026-11-15) |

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

Note, updated 2026-11-15: when this table was written `useViewerSession.ts` asked SS2 for `keepFrame: false`.
It now asks for a frame only when the effective set holds RECORD_SA and the recipient consented (test
"NFR-24: no RECORD_SA restriction means keepFrame is false even with consent"), so a live session with the
real assessor can supply one. That has run only against scripted assessors, not a real camera.

Not yet shown: the live camera demonstration of these cases on a laptop or phone.

## 2026-11-15 — Brian + Claude Code session: integration branch `brian/1.5.2-integration`

Branch at `68e566c`, built on `main` at `8eed36f`; the work was done on 2026-11-14 and 2026-11-15 and
includes Amaurys's `amaurys/12.4-12.7-updates-integration` by merge. The rows above were rewritten against
it: every row's evidence is a test that exists at this commit, and results are recorded only where that
test, or a stated inspection, proves the requirement as worded.

| Scope | Evidence | Recorded result |
|---|---|---|
| Whole suite | `GV_TEST_CA` set to the root CA, `npm test`: core 249, web 323, server 82 (0 skipped); `npm run typecheck` and `npm run build` pass; `node --test scripts/demo.test.mjs scripts/christopher/score-trials.test.mjs scripts/christopher/device-flow.test.mjs`: 5 pass. With no certificate (CI) the server run is 81 passing and 1 skipped (the TLS test) | pass, 2026-11-15 |
| Live run on one laptop | 2026-11-14, two browser origins, the real server with a scratch database: two accounts registered; a photo composed and sent under NUM_VIEWERS; the recipient concealed with the camera denied; the permit request reached the sender automatically; the sender removed the restriction and the photo decrypted and showed; the sender withdrew and it concealed at once; the activity view listed each step; sign-in survived a reload; a second package arrived in the open inbox without navigation | observed once, by hand; feeds FR-05, FR-12, FR-14, FR-17, FR-24, FR-25 and NFR-16 above |
| Real server and client | `server/src/clientE2E.test.ts`, `server/src/integration.test.ts`, `server/src/permitFlow.test.ts`, `web/src/api.http.test.ts`: send, key release, refusal, permit request, the sender's numbered answers, revoke and the audit, through the real client against the real server | pass, automated |
| Server hardening | `server/src/hardening.test.ts` (a malformed request target, a bad socket frame or an oversized one cannot end the process) and `server/src/storage.test.ts` (inbox summaries without ciphertext, a bounded number of live packages per recipient, repeats merged in the audit log, open permit requests independent of the audit window, bounded challenges) | pass, automated |
| Measurement tooling | `core/src/harness.test.ts`, `core/src/measure.test.ts`, `web/src/ss3/measureReport.test.ts`, `web/src/ss3/Measure.test.tsx`; `npm run measure:size` printed 63.7% of all lines in `web` and 69.7% excluding tests (rule in NFR-17) | tooling passes on synthetic fixtures; first browser run 2026-11-21 on the laptop (NFR-01 and NFR-02 rows); NFR-07 and NFR-08 have laptop calibration observations only (dated section 2026-11-21), NFR-10 has no measured number |

Not run, and so not recorded as passing: any real camera or face count in the integrated app, any phone, a
second physical device, `npm run demo` over TLS on the LAN, the
Window Management permission prompt, and session expiry against a real expired token. M4's proof as the
roadmap words it (a second physical device, concealing when a second person appears) is not met.

## 2026-11-15 — Fergie: merged `main` re-checked, RECORD_SA finding closed in the M11/M14 suite

Branch `fergie/m4-integration-record-sa` from `main` at `aaa04f7` (PR #17 merged). Run on Fergie's laptop
from a clean `npm ci`, Node 22.23.4, no dev root CA, so the TLS test skips as on CI.

| Scope | Evidence | Recorded result |
|---|---|---|
| Merged `main` before any change | `npm run typecheck`, `npm test` (core 249, web 323, server 81 passing and 1 skipped), `npm run build`; `node --test scripts/demo.test.mjs scripts/christopher/score-trials.test.mjs scripts/christopher/device-flow.test.mjs`: 5 pass | pass, 2026-11-15; matches Brian's counts without the certificate |
| M11 and M14 on merged `main` | `web/src/ss3/contentOpensAndConceals.test.ts` unchanged from PR #13: 12 M11 and 11 M14 tests | pass, 2026-11-15 |
| RECORD_SA finding of 2026-11-08 | Same file, new block "M4 follow-up": `FrameOnRequestAssessor` returns a frame only when the request sets `keepFrame`, as `ss2/browserAssessor.ts` does. With consent the viewer asks for a frame and the content opens (FR-05, FR-20, claim 11); with consent and the camera denied it conceals with only RECORD_SA unmet (FR-23, NFR-21); refused consent never asks for a frame and nothing opens (FR-06, NFR-24); a package without RECORD_SA never asks for one, even with consent (NFR-24) | pass, automated (4 tests) |
| The new tests catch the fault | `useViewerSession.ts` temporarily set to `keepFrame: false` (the behaviour found on 2026-11-08): 2 of the 4 fail; set to `keepFrame: true`: the other 2 fail; restored: 27 of 27 pass | pass, 2026-11-15 |
| After the change | `npm run check`: all typechecks, core 249, web 327, server 81 passing and 1 skipped, production build | pass, 2026-11-15 |

The RECORD_SA note under "M14 status by restriction type" is now covered at the viewer level: a package
under RECORD_SA opens with consent when SS2 keeps frames only on request. Still not run: RECORD_SA, M11 and
M14 with a real webcam in the integrated app, and M4's second physical device with a second person.

## M15 high-priority verification worksheet

M15 is the requested milestone label; the existing requirement record above remains the source for
requirement wording and priorities. This worksheet does not rename or declare completion of M5.
Copy it for a verification run. Every row starts unreviewed; existing automated passes above remain
historical evidence until their build, scope and limitations are checked against this run.

- Date/operator: _not recorded_
- Commit plus local patch identifier: _not recorded_
- Node/npm, OS, browser and physical device versions: _not recorded_
- Automated log (`npm run check`, `npm run check-links`), skips and failures: _not recorded_
- WBS 13.2 worksheet and supporting files: _not recorded_
- Measurement JSON files, configuration, calibration/held-out validation split: _not recorded_

For each row enter PASS, PARTIAL, FAIL or NOT RUN, the exact evidence path/test/run, and any remaining
limitation. PASS requires evidence for the requirement as worded. Carry forward unresolved limitations
such as browser storage versus secure hardware, plaintext lifetime, physical sensors and mobile operation.
NFR-04 needs sponsor review. NFR-23/24 require the documented RECORD_SA exception to be resolved with
Brian/sponsor; do not silently treat the exception as satisfying the SRS. NFR-19 still needs a reader check.

| ID | Requirement | This run | Evidence | Remaining limitation / owner |
|---|---|---|---|---|
| FR-01 | Display to the recipient the reason a viewing request was denied | NOT RUN | | |
| FR-02 | Show the sender a summary of restrictions before sending | NOT RUN | | |
| FR-04 | Obtain image data from the front camera solely to evaluate restrictions | NOT RUN | | |
| FR-05 | Detect an absent, obstructed or unresponsive sensor and report it to the decision process | NOT RUN | | |
| FR-06 | Obtain consent through the platform permission mechanism before any sensor use | NOT RUN | | |
| FR-07 | Hold decryption keys in the platform's secure storage | NOT RUN | | |
| FR-08 | Transmit content only in encrypted form | NOT RUN | | |
| FR-09 | Bind restrictions to content so neither can be substituted independently | NOT RUN | | |
| FR-10 | Encrypt on the sender's device before content leaves it | NOT RUN | | |
| FR-11 | Sender can attach one or more restrictions before sending | NOT RUN | | |
| FR-12 | Sender can specify which recipients may open content | NOT RUN | | |
| FR-14 | Verify identity before releasing any key | NOT RUN | | |
| FR-15 | Refuse to release a key to any party the sender did not name | NOT RUN | | |
| FR-16 | Decrypt only into recipient device memory | NOT RUN | | |
| FR-18 | Assess surroundings on the recipient's own device before display | NOT RUN | | |
| FR-19 | Determine whether anyone other than the recipient can view the screen | NOT RUN | | |
| FR-20 | Display only when every restriction is satisfied | NOT RUN | | |
| FR-21 | Withhold when the assessment does not reach a confident result | NOT RUN | | |
| FR-22 | Repeat the assessment at a fixed interval while displayed | NOT RUN | | |
| FR-23 | Conceal when a restriction stops being satisfied | NOT RUN | | |
| FR-24 | Sender can revoke access to delivered content | NOT RUN | | |
| NFR-01 | Access decision within 2 s for ≥ 95% of requests | NOT RUN | | |
| NFR-02 | Re-assess at least every 3 s while displayed | NOT RUN | | |
| NFR-04 | Implement the access control method in the sponsor's patent | NOT RUN | | |
| NFR-05 | Explicit consent before any camera use, per recording and consent law | NOT RUN | | |
| NFR-06 | Operate within host platform sensor and permission limits | NOT RUN | | |
| NFR-07 | False accept (unauthorized viewer present, access granted) ≤ 1% of assessments | NOT RUN | | |
| NFR-09 | Conceal displayed content if the assessment stops returning results | NOT RUN | | |
| NFR-11 | Content encrypted at every point outside authorized recipient memory | NOT RUN | | |
| NFR-13 | The assessment component cannot reach decrypted content | NOT RUN | | |
| NFR-16 | Operate on at least one mobile platform and one desktop browser | NOT RUN | | |
| NFR-18 | Protect and send in ≤ 4 steps | NOT RUN | | |
| NFR-19 | Refusal reasons in language assuming no technical knowledge | NOT RUN | | |
| NFR-21 | Conceal whenever the state of the surroundings cannot be determined | NOT RUN | | |
| NFR-22 | Conceal when offline and a check cannot be performed locally | NOT RUN | | |
| NFR-23 | Process all camera data on device; never transmit it | NOT RUN | | |
| NFR-24 | Discard camera data immediately after each assessment; retain no images | NOT RUN | | |

### Measurement workflow and interpretation

1. Use `?demo=measure` on each actual target device. Record build, device and configuration before Start.
2. Keep tuning runs labelled calibration. Clear results and choose validation for held-out observations
   with fixed thresholds. Record sample sizes, conditions and the collection protocol; adjacent ticks
   are correlated, so rates are observations rather than statistical proof.
3. Export the original JSON and CSV; keep them with the run. Run
   `npm run measure:score -- /path/to/gv-measure.json` and save its output alongside them.
4. The CLI recomputes native exports from every tick, including settling/error ticks for NFR-01.
   NFR-07 counts only decided unauthorized-viewer ticks; nobody/phone situations have separate rates.
   Empty categories remain unmeasured. A legacy trials-only file has a narrower latency population and
   pools refusal situations; do not use its false-accept headline to sign off NFR-07.
5. Capture real photo restoration separately for NFR-10 (Medium priority); the measurement screen's
   state-machine timing excludes decrypt/render. NFR-08 is also Medium, not an M15 High requirement.


## 2026-11-15 — local WBS 13.2 / M15 preparation

Base `aaa04f76c1120eff60cdd76b15f6ba3d2de9310b`, local branch
`christopher/13.2-m15-verification`, uncommitted review changes. Node 24.21.0, npm 11.19.0.

- Completed: native measurement export scoring now recomputes the screen's rates from all ticks;
  regression fixtures cover differing populations, errors, empty categories and malformed input.
- Completed: real AES-GCM gate rehearsal of conceal/recovery, permit denial/removal and terminal
  revocation; a separate regression covers an obstructed sensor. Sensors, transport and object URLs
  in this viewer suite are scripted/emulated; it is not a browser or phone demonstration.
- Completed: script tests now run under `npm test` and therefore the existing CI and `npm run check`.
- Validation: `npm run check` passed: typechecks, core 249, web 325, server 81 passing / 1 skipped,
  scripts 9 passing, production build. Total 664 passing, 1 skipped. `npm run check-links` passed.
- The TLS test skipped because no development certificate exists in this checkout.

## 2026-11-15 — WBS 15.2 tuning implementation

Base `bb57ce27dcb6e3b4fa37142752ee587e311fb086`; local branch
`christopher/15.2-false-accept-reject-tuning`.

- Completed: calibration threshold sweep through the shared engine, baseline/candidate comparison,
  separate NFR-07/NFR-08 populations, sample-count guards and deterministic candidate selection.
- Completed: frozen-candidate validation using observed decisions; rejects calibration reuse, wrong
  phase, changed build/device/browser/settings and malformed score data.
- Tests: `scripts/christopher/tune-trials.test.mjs` uses synthetic fixtures for weak second faces,
  recording-device scores, absent populations, errors, unsafe candidates and held-out validation.
- Scope: code and regression fixtures; no collected measurement dataset was supplied for tuning.
- Next: use the README WBS 15.2 procedure to collect data, select a candidate and record validation.
- Validation: `npm run check` passed with 249 core, 325 web, 82 server and 15 script tests
  (671 passing, no skips), all typechecks and the production build. `npm run check-links` and
  `git diff --check` passed. The server TLS regression ran in this checkout.

## 2026-11-21 — Amaurys: WBS 15.6 security review, FR-01 and FR-13

Branch `amaurys/15.3-15.6-15.7-review-tests`, based on `main` at `e8bc038`; commits `ac59c90`, `c487ec9`, `e6a7767`.

- Security review of the trust boundary (WBS 15.6), against `CLAUDE.md` invariants and the ROADMAP open items.
  Fixed with tests: withdrawing now erases the stored ciphertext and every wrapped key (`server/src/packages.ts`,
  `revokePackage`; `server/src/integration.test.ts`: "security review (WBS 15.6): withdrawing erases the stored
  ciphertext and every wrapped key for good"); the server refuses content types that can carry script, such as
  SVG and HTML (`parsePackage`; "security review (WBS 15.6): a package whose type can carry script is refused and
  nothing is stored"); the consent step says what an unlock request tells the sender (NFR-05 row above).
- Proposed for the ROADMAP open items (Brian's doc): a compromised or scripted recipient device, screenshots and
  screen recording are out of scope; packages, answers and viewer totals are not signed by the sender's device, so
  a compromised server could forge or relabel them; signing out does not end the server session before it expires.
- FR-01 and FR-13 rows updated above.
- Validation: `npm run check` passed on 2026-11-21 with 249 core, 330 web, 84 server and 15 script tests
  (678 passing, no skips; the TLS test ran), all typechecks and the production build.

## 2026-11-21 — Amaurys: WBS 15.3 latency measurement (laptop)

Build `e8bc038`; Windows laptop 960QFG with its built-in webcam; Microsoft Edge 157; `?demo=measure`, phase
calibration, NUM_VIEWERS 1, face threshold 0.5, tick 2000 ms. Two sessions, 135 ticks. Files and the scorer's
output: `measurements/2026-11-21-laptop/` (`npm run measure:score -- measurements/2026-11-21-laptop/combined.json`).

- NFR-01: 135 of 135 decisions within 2 s (100%); median 20 ms, p95 35 ms, max 63 ms. No tick errored.
- NFR-02: 131 tick gaps, median 2025 ms, p95 2044 ms, max 2069 ms; none over 3000 ms.
- Observations by situation (calibration, not held-out, not a phone): one authorised viewer 48 ALLOW, 0 false
  rejects; two people in view 18 DENY, 0 false accepts; nobody in front 27 UNKNOWN, all concealed. NFR-07 and
  NFR-08 rows stay with their owners for the phone run.
- Not measured: NFR-10 (no change was marked, so there is no change-to-restore time). The first two phone-pointed
  attempts had NO_EXT_RECORDING off, so their ticks only checked NUM_VIEWERS.
- Third session, 21:19 UTC, NUM_VIEWERS 1 + NO_EXT_RECORDING, phone pointed at the screen throughout (35 ticks,
  `phone-pointed-with-recording-check.rebuilt.json` and its `.score.json`): the object detector ran on every check with
  a camera picture and returned no detection at all, not even a person, while a face was found on 29 of 34. The phone
  was never detected: 30 ALLOW, 0 DENY, 5 UNKNOWN, so the content stayed visible on 30 of 35 checks. NFR-01 34 of 35
  within 2 s (97.1%), median 97 ms, p95 148 ms; the first check with a picture took 4048 ms while the detectors
  loaded, and the gap after it was 6064 ms (NFR-02); every other gap was at most 2158 ms.
- Defects for the detector owners (SS2/SS3), to triage under WBS 13.3: EfficientDet-Lite0 returns nothing on this
  laptop and Edge (GPU delegate, input frame or model file to be checked), so NO_EXT_RECORDING cannot refuse; and the
  detectors load during the first timed check instead of before it.

## 2026-11-22 — Fergie: SS2 covered-lens check (FR-05)

Branch `fergie/m4-integration-record-sa`, `main` at `c934738` merged in. Run on Fergie's laptop from a clean
`npm ci`, Node 22.23.5, no dev root CA.

| Scope | Evidence | Recorded result |
|---|---|---|
| Finger over the lens (FR-05) | The 2026-11-15 live run showed a finger letting light through: mean luma stayed above `OBSTRUCTED_LUMA` (20), so SS2 said `ok` with no face. `web/src/ss2/lens.ts` now computes mean and spread of the 32x24 probe (`lumaStats`) and `looksObstructed` also flags a flat frame (spread under `COVERED_SPREAD` 6) whose mean is under `COVERED_MAX_LUMA` (110). `camera.ts` exposes `lensStats(video)`; `browserAssessor.ts` uses it and skips face detection on a covered lens | pass, automated |
| Synthetic frames | `web/src/ss2/lens.test.ts`, 7 tests: two-pixel mean and spread; an empty buffer reads as dark; dark lens obstructed; reddish flat frame with mean above 20 obstructed; a view with a face-sized darker area not obstructed; a dim room with detail not obstructed; a bright blank wall flat but not obstructed | pass, automated |
| Assessor wiring | `web/src/ss2/browserAssessor.test.ts`, 4 new tests: finger case reports `obstructed` and runs no face detection; dark lens `obstructed`; clear view runs face detection once and reports `ok`; an obstructed camera makes the object check unavailable (NFR-21) | pass, automated |
| The new tests catch the fault | `looksObstructed` set back to brightness only: 3 of the 11 new tests fail; brightness cap removed (any flat frame counts): the blank-wall test fails; restored: all pass | pass, 2026-11-22 |
| Whole suite after the change | `npm run typecheck`; `npm test`: core 249, web 345, server 83 passing and 1 skipped (TLS, no certificate), scripts 15; `npm run build` | pass, 2026-11-22 |

The thresholds (6 and 110) are starting values from synthetic frames. Still not run: the finger, a sticker
and a dark room in front of a real webcam with this check, which should be done before the showcase.
