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
| FR-05 | Detect an absent, obstructed or unresponsive sensor and report it to the decision process | High | SS2 | | | |
| FR-06 | Obtain consent through the platform permission mechanism before any sensor use | High | SS2/SS4 | | | |
| FR-07 | Hold decryption keys in the platform's secure storage | High | SS1 | | | |
| FR-08 | Transmit content only in encrypted form | High | SS1 | | | |
| FR-09 | Bind restrictions to content so neither can be substituted independently | High | SS1 | T | `core/src/crypto.test.ts` tamper case | |
| FR-10 | Encrypt on the sender's device before content leaves it | High | SS1 | | | |
| FR-11 | Sender can attach one or more restrictions before sending | High | SS3/SS4 | T | `core/src/restrictions.test.ts` | |
| FR-12 | Sender can specify which recipients may open content | High | SS4/SS1 | | | |
| FR-13 | Sender can reuse a restriction set from an earlier send | Low | SS4 | | | |
| FR-14 | Verify identity before releasing any key | High | SS1 broker | | | |
| FR-15 | Refuse to release a key to any party the sender did not name | High | SS1 broker | | | |
| FR-16 | Decrypt only into recipient device memory | High | SS1 | | | |
| FR-17 | Record time, requesting party and outcome of every key release request | Medium | SS3/server | | | |
| FR-18 | Assess surroundings on the recipient's own device before display | High | SS2 | | | |
| FR-19 | Determine whether anyone other than the recipient can view the screen | High | SS2/SS3 | T | `core/src/evaluate.test.ts`: "FR-19, FR-23: two faces under NUM_VIEWERS max 1 is TOO_MANY_FACES", "FR-19: ALLOW_PEOPLE … a second face", "FR-19: a person joining pushes the running total over the maximum on this tick" | partial (2026-09-13): SS3 half passes, a second face in the assessment is refused; SS2 live detection on a phone not yet verified |
| FR-20 | Display only when every restriction is satisfied | High | SS3 | T | `core/src/evaluate.test.ts`: "FR-20, claim 1 step 5(i): allows only when every verdict is SATISFIED", "FR-20, claim 9: NO_EXT_RECORDING with no recording device in view is satisfied", "FR-20, claim 10: NO_EXT_DISPLAY with one built-in screen and no extended desktop is satisfied", "FR-20, FR-23: one unmet restriction among many withholds display"; `core/src/viewerMachine.test.ts`: "FR-20: VISIBLE is reachable only through an allowing decision" | pass (2026-09-13), engine and state machine |
| FR-21 | Withhold when the assessment does not reach a confident result | High | SS3 | T | `core/src/evaluate.test.ts`: "FR-21: no face in frame is UNKNOWN NO_FACE", "FR-21: a face below the score threshold …", "FR-21: ALLOWED_LOCATION whose accuracy circle straddles the fence is UNKNOWN", "FR-21, NFR-21: an UNKNOWN verdict alone withholds display" | pass (2026-09-13) |
| FR-22 | Repeat the assessment at a fixed interval while displayed | High | SS3 | | | |
| FR-23 | Conceal when a restriction stops being satisfied | High | SS3 | T | `core/src/viewerMachine.test.ts`: "FR-23, Fig. 4 step 428: VISIBLE + DECISION(!allow) -> CONCEALED", "FR-23: a disallowing decision never leaves or produces VISIBLE", "M3 SS3 demo (FR-20, FR-23, NFR-14)" | pass (2026-09-13), decision and state; dropping the key on screen is the Stage 5 hook, pending Stage 3 |
| FR-24 | Sender can revoke access to delivered content | High | SS1 broker/SS3 | | | |
| FR-25 | Notify the sender when a viewing attempt is refused | Medium | SS4/server | T, D | `core/src/viewerMachine.test.ts`: "claim 1 step 4: the first refused decision of a session is a new refusal", "FR-25, claim 1 steps 4-5: a whole session requests on each new refusal and displays after removal"; delivery is the Stage 8 M4 step | partial (2026-09-13): the decision of when to notify passes; sending it to the sender needs the Stage 5 hook, Stage 7 server and Stage 8 wiring |

## Non-functional requirements

| ID | Requirement (short) | Priority | Owner | Method | Evidence | Result |
|---|---|---|---|---|---|---|
| NFR-01 | Access decision within 2 s for ≥ 95% of requests | High | SS3/SS2 | M | | |
| NFR-02 | Re-assess at least every 3 s while displayed | High | SS3 | M | | |
| NFR-03 | ≤ 10% battery per hour of continuous viewing | Medium | SS2 | M | | |
| NFR-04 | Implement the access control method in the sponsor's patent | High | all | I | `CLAUDE.md` "The patented method"; sponsor review | |
| NFR-05 | Explicit consent before any camera use, per recording and consent law | High | SS4 | | | |
| NFR-06 | Operate within host platform sensor and permission limits | High | SS2 | | | |
| NFR-07 | False accept (unauthorized viewer present, access granted) ≤ 1% of assessments | High | SS2/SS3 | M | | |
| NFR-08 | False reject (legitimate situation refused) ≤ 5% of assessments | Medium | SS2/SS3 | M | | |
| NFR-09 | Conceal displayed content if the assessment stops returning results | High | SS3 | | | |
| NFR-10 | Restore display within 5 s of the assessment returning to satisfied | Medium | SS3 | M | | |
| NFR-11 | Content encrypted at every point outside authorized recipient memory | High | SS1 | | | |
| NFR-12 | Retain a record of every access decision with requesting party and outcome | Medium | SS3 | | | |
| NFR-13 | The assessment component cannot reach decrypted content | High | SS2/SS3 | I | `core/src/assessment.ts` interface has no content path | |
| NFR-14 | Assessment and cryptography separable without modifying the other | Medium | all | I | `core/src/fakes.test.ts` (assessor seam, ScriptedAssessor); crypto side pending Stage 3 | |
| NFR-15 | Documentation sufficient for a new team to build and run from source | Medium | all | I | `README.md` | |
| NFR-16 | Operate on at least one mobile platform and one desktop browser | High | SS4 | D | | |
| NFR-17 | Platform-specific code ≤ 20% of the codebase | Low | all | M | line count `packages/web` vs total | |
| NFR-18 | Protect and send in ≤ 4 steps | High | SS4 | D | | |
| NFR-19 | Refusal reasons in language assuming no technical knowledge | High | SS4 | I | `core/src/describe.ts` | |
| NFR-20 | First-time recipient can open permitted content without external instruction | Medium | SS4 | D | | |
| NFR-21 | Conceal whenever the state of the surroundings cannot be determined | High | SS3 | T | `core/src/evaluate.test.ts`: "NFR-21: camera permission denied …", "NFR-09, NFR-21: camera stale/obstructed/absent …", "NFR-21: ALLOWED_LOCATION with missing/negative/NaN/infinite accuracy …", "NFR-21: NO_EXT_RECORDING without an object check, or with the detector unavailable, is UNKNOWN", "NFR-21, claim 10: a lone screen that is not the built-in panel could be a projector, so UNKNOWN", "NFR-21: NO_EXT_DISPLAY without screen details, unsupported, denied or not assessed is UNKNOWN DISPLAY_UNKNOWN", "NFR-21: RECORD_SA with consent but no captured frame …" | pass (2026-09-13) |
| NFR-22 | Conceal when offline and a check cannot be performed locally | High | SS3 | T | `core/src/evaluate.test.ts`: "NFR-22: every check runs locally, so being offline changes no verdict" (all nine types, four assessments, online vs offline decisions identical) | pass (2026-09-13): no check needs the network, so offline never skips a check |
| NFR-23 | Process all camera data on device; never transmit it | High | SS2 | I | `web/src/ss2/browserAssessor.ts`: no network call anywhere in `ss2/`; `frameJpeg` only when `keepFrame` | pass, inspection (2026-09-06) |
| NFR-24 | Discard camera data immediately after each assessment; retain no images | High | SS2 | I | `web/src/ss2/browserAssessor.ts`: one pass per tick, probe canvas cleared, no frame stored; `frameJpeg` only under RECORD_SA consent | pass, inspection (2026-09-06) |
| NFR-25 | Retain access decision records no longer than 90 days | Medium | server | T | `server/src/db.test.ts` | pass (2026-09-06) |
