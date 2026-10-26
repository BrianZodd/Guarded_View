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
| FR-19 | Determine whether anyone other than the recipient can view the screen | High | SS2/SS3 | | | |
| FR-20 | Display only when every restriction is satisfied | High | SS3 | | | |
| FR-21 | Withhold when the assessment does not reach a confident result | High | SS3 | | | |
| FR-22 | Repeat the assessment at a fixed interval while displayed | High | SS3 | | | |
| FR-23 | Conceal when a restriction stops being satisfied | High | SS3 | | | |
| FR-24 | Sender can revoke access to delivered content | High | SS1 broker/SS3 | | | |
| FR-25 | Notify the sender when a viewing attempt is refused | Medium | SS4/server | | | |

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
| NFR-21 | Conceal whenever the state of the surroundings cannot be determined | High | SS3 | T | | |
| NFR-22 | Conceal when offline and a check cannot be performed locally | High | SS3 | T | | |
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
| Integration checks | `npm run check`: typecheck all workspaces, 47 core tests, 1 server test, web production build | pass, 2026-10-25 |
| Demo | `packages/web/src/ss2/AssessorDemo.tsx`, `?demo=ss2`: account/restriction selectors, per-restriction verdicts, demo key status | build/typecheck pass; live camera demonstration pending |

### Scope and remaining integration

These tests verify local restriction evaluation and the local key-release gate. They do not prove
FR-14 authentication or FR-15 broker authorization. The server currently exposes only health and
WebSocket scaffolding; the authenticated key endpoint and SS1 wrapping/unwrapping are absent.
The provider injected into `createKeyReleaseGate` is the SS1 integration seam. The demo provider
creates a fresh non-extractable AES-GCM key; it does not fetch a sender's content key. Account
selection in the demo is explicitly labelled as a demo, not authentication. No real content is shown.
The gate retains no key; a future content viewer must drop its key/plaintext on conceal.

### Live demonstration to capture

Run `npm run dev`, open `https://localhost:5173/?demo=ss2` in desktop Chrome and permit camera
use. With exactly one confident face and no extended display, choose ALLOW_PEOPLE + fergie:
expect SATISFIED and demo key released. Stop before changing account or restriction. Repeat with
ALLOW_PEOPLE + mallory (NOT_ALLOWED_PERSON), DENY_PEOPLE + fergie (DENIED_PERSON), and
DENY_PEOPLE + mallory (SATISFIED). Cover the lens or introduce a second person: expect key
withheld. Stop: expect key withheld. An unsupported display check also withholds; this is expected.
Screenshots of these outcomes are additional manual evidence, not yet recorded as completed.
