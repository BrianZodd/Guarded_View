# FORGE — Guarded View design spec

⏳ TEMPORARY — DELETE WHEN: BLUEPRINT.md Stage 8 (integration) ships → essence already in CLAUDE.md,
decisions already in DECISIONS.md, the restriction and conflict tables to ARCHIVE.md.

Written 2026-09-06 from the patent (US 11,055,437 B2), the SRS (Module 8, July 18 2026), the proposal
(August 2 2026), the two July progress reports, and the Claude Cowork build briefing. The team's
documents are taken as given. What this spec questions is the *build* decisions: languages, libraries,
platform, and how much of the method to implement for real in one semester.

## 1. The ask, reflected back

Brian, dictated: build the simplest thing that passes the class and satisfies the sponsor. As local as
possible, no Supabase. Read the patent and treat it as the thing that matters. Question the software
choices already made, not the requirements documents. Set up the GitHub repo so the weekly report can
say it happened. Give a stack, a Forge spec and a Blueprint, and scaffold it.

Extracted constraints: four students, one fall semester (ends Fri 4 Dec 2026), no budget, no hardware
beyond phones and laptops, weekly graded reports that need two real tasks per person, M3 on Oct 23
requires each subsystem to demo alone, M4 on Nov 13 requires two physical devices and a concealment
when a second person appears, M5 on Nov 27 requires a recorded result for all fifty requirements.

## 2. What we are building

One web application and one small server. The sender picks a photo or a short text, picks recipients
by account name, picks restrictions from the nine patent types, sees a summary, and sends. The content
is encrypted on the sender's device with AES-256-GCM, the canonical restriction set is bound into the
ciphertext as authenticated data, and the content key is wrapped for each recipient with that
recipient's public key. The server stores the package and pushes a notification.

The recipient opens the package. The server verifies the device's identity with a signed challenge and
releases that recipient's wrapped key. The device unwraps it into a non-extractable key and holds it.
The camera opens with the platform permission prompt after an explanation. Every two seconds the device
runs one face-detector pass, optionally reads location and screen state, discards the frame, and hands
a small structure to the evaluation engine. The engine produces a verdict per restriction. When all are
satisfied the content is decrypted into memory and shown with a visible "checking your surroundings"
indicator. When any verdict is unsatisfied or unknown, the content is concealed, the plaintext buffer is
overwritten, and the recipient sees a plain-language reason. From that state the recipient can ask the
sender to unlock; the sender sees a structured summary of the situation (and a low-resolution frame if
they set `RECORD_SA` and the recipient consented), and chooses to remove the restriction, keep it, or
replace it with a different one. The device re-evaluates and displays or stays concealed. The sender
can revoke at any time. Every key release and every state change is logged, and logs are pruned at 90
days.

### What the patent requires and where each step lives

| Claim 1 step | Where |
|---|---|
| Receive information and its restrictions | `ProtectedPackage.restrictions` arrives in plaintext with the ciphertext |
| Collect situational awareness | `Assessor.assess()` in `packages/web/src/ss2/` |
| Determine whether each restriction is satisfied | `evaluate()` in `packages/core/src/evaluate.ts` |
| Cause the restriction to be removed by the remote source device when unsatisfied | `PERMIT_REQUEST` event → sender prompt → `PermitResponse` |
| Display when satisfied or when removed by the source | viewer state machine, `VISIBLE` |

Figure 4's loop (424–428) is the two-second tick. Figures 7B and 7C are the `AWAITING_SOURCE_PERMIT`
state and the three-way `PermitResponse`.

## 3. Non-goals and honest limits

- No face recognition. Identity is the authenticated account. `VIEW_TOGETHER` is deferred.
- Recording-device detection is a phone-shaped object in the camera view (`cell phone`, EfficientDet-Lite0).
  A camera outside the front camera's view is not seen. Screen mirroring and casting are invisible to
  the web, so `NO_EXT_DISPLAY` never claims to rule them out (DECISIONS 2026-09-13).
- No hardware keystore. Keys are non-extractable `CryptoKey`s in IndexedDB. Documented, not implied.
- No true memory zeroing. JavaScript cannot guarantee it. We overwrite our own buffer, revoke object
  URLs, drop references, and say exactly that.
- No offline mode, no service worker, no push notifications when the app is closed.
- One device per account. Adding a second device is out of scope.
- No audio analysis, no biometrics beyond face count. The patent allows them; we do not need them.
- No multi-server split (patent Fig. 6). The destination device does all evaluation.

## 4. Decisions challenged

| Prior decision | Verdict | Why |
|---|---|---|
| TypeScript across the board | **keep** | one language for four people; Node runs it directly now |
| React Native on mobile (July report, ED2 README) | **change → web app in Chrome** | no native build, no Expo, one codebase satisfies NFR-16; every sensor has a web API |
| PWA with service worker (briefing) | **change → manifest only, no worker** | the worker would cache ciphertext by default and nothing requires offline; delete the hazard |
| Monorepo core / web / server / testkit | **keep three, drop testkit** | tests live with their package; the measurement harness is a screen |
| Vision library undecided since July | **decide: MediaPipe tasks-vision FaceDetector** | sponsor's steer, literature review's pick, one dependency, 200 KB model, GPU in the browser; measure battery in Stage R rather than keep debating |
| OpenCV for frame handling (proposal 5.2) | **drop** | a `<video>` element and a canvas do the frame handling; OpenCV.js is 8 MB of WASM for nothing we need |
| Face recognition for ALLOW/DENY/VIEW_TOGETHER | **change → identity by account** | patent col. 5 l. 40 permits email or numeric identifier; a second model and an enrollment flow do not fit the semester |
| "Hold keys in Android Keystore" (proposal 4.1) | **change → non-extractable Web Crypto keys in IndexedDB** | consequence of dropping native; the limit is written down |
| Hosted backend | **never was; confirm local Node** | Supabase and Firebase add accounts, dashboards and a network dependency to a demo that lives on one laptop |
| Express or another framework | **no framework** | the server is a dozen routes; `node:http` + `ws` + `node:sqlite` is fewer things to explain in Q&A |
| Passwords for login | **change → device keypair + signed challenge** | real FR-14 verification, nothing to hash or leak, and it doubles as the key-wrapping identity |
| Weekly measurement left to November | **change → instrument from Stage 5** | M5 wants numbers; `performance.now()` around the decision path costs nothing now |

## 5. Stack, final

| Layer | Choice | Version | Note |
|---|---|---|---|
| Language | TypeScript | 7.0 | native compiler; `erasableSyntaxOnly` so Node can run server code unbuilt |
| Runtime | Node | 24 | type stripping, `node:sqlite`, `fetch`, Web Crypto all built in |
| Client | React + Vite | 19 / 8 | one app for Android Chrome and desktop Chrome |
| Vision | `@mediapipe/tasks-vision` | 1.0 | FaceDetector, BlazeFace short-range, WASM + GPU delegate, served locally |
| Crypto | Web Crypto | platform | AES-256-GCM, RSA-OAEP, ECDSA P-256, SHA-256 |
| Server | `node:http` + `ws` + `node:sqlite` | 8.x for ws | ~300 lines |
| HTTPS | mkcert | installed | `npm run certs`, CA installed on the phone once |
| Tests | Vitest 5 (core), `node:test` (server) | | |
| CI | GitHub Actions | | typecheck, test, build on every push |
| Repo | github.com/BrianZodd/guarded-view | private | collaborators invited by Brian |

## 6. Restriction implementation status

See `CLAUDE.md` "Restriction status". Five real, one real-on-desktop, one real in the engine with its SS2
detector pending, one consent-gated real, one deferred. Nothing is advisory (DECISIONS 2026-09-13). The bare-minimum demo for M4 uses `NUM_VIEWERS` with `max: 1`; that is UC-02 and
UC-03 exactly.

## 7. Architecture

Four subsystems, one trust boundary, three deployment locations (sender device, server, recipient
device). Same as the proposal's Figure 2. In code:

- **SS1** `packages/core/src/crypto.ts` (pure helpers, tested under Node), `packages/web/src/ss1/`
  (IndexedDB keystore, key release gate), server key release broker.
- **SS2** `packages/web/src/ss2/` (camera, face detector, location, display, the `Assessor`).
- **SS3** `packages/core/src/evaluate.ts`, `viewerMachine.ts`, `packages/web/src/ss3/` (tick loop,
  audit posting).
- **SS4** `packages/web/src/ui/` (login, inbox, compose in four steps, viewer, sender prompts).

The boundary is `SituationalAssessment`: the only thing SS2 produces and the only thing SS3 consumes.
It has no field that could carry content and SS2 has no import from SS1 or SS3.

## 8. Security model in plain words

- What is real: content is never stored or transmitted in the clear; the restrictions cannot be
  changed without decryption failing; the server cannot read content or use a key; only the device
  that registered an account can log in as it; only named recipients receive a wrapped key;
  revocation stops future key releases; the camera frame is analysed and dropped.
- What is not: a compromised recipient device can do anything a recipient can; a second phone pointed
  at the screen from outside the front camera's view is not detected; an already-open plaintext cannot be recalled; IndexedDB keys are
  protected by the browser profile, not by hardware.

## 9. Conflicts flagged for the sponsor

1. **Patent step 730 vs NFR-23.** Resolved provisionally as summary-always, frame-under-RECORD_SA
   (DECISIONS 2026-09-06). Needs the sponsor's agreement.
2. **`NO_EXT_DISPLAY` on Android** cannot be determined. Fail-closed today. Sponsor may prefer advisory
   on mobile.
3. **`VIEW_TOGETHER` deferred.** Authored and bound, never satisfied. Sponsor may want it in M6.
4. **`NO_EXT_RECORDING` now enforced** by object detection per claim 9, superseding SRS 1.2's advisory
   note (DECISIONS 2026-09-13). The sponsor should hear that the SRS and the build differ here.
5. **Zero faces conceals.** A recipient who looks away for a moment loses the content for a tick.

## 10. Success criteria

- **M3 (Oct 23):** SS1 encrypts, tampers, fails; SS2 shows live face count on the phone; SS3 replays
  scripted assessments through the engine and state machine in tests; SS4 walks the four-step compose
  and the viewer against fakes. Each without the others.
- **M4 (Nov 13):** Brian's laptop sends to a phone; the phone opens it alone; Fergie steps into frame;
  it conceals within one tick; she steps out; it restores within 5 s. Then a permit request round trip.
- **M5 (Nov 27):** `TEST-RECORD.md` has a result in every row, including measured false accept and
  false reject rates from the harness and a battery number from a one-hour run.
- **M6 (Dec 4):** the M4 demo, rehearsed, on venue-independent networking (laptop hotspot).

## 11. Open for Brian

Listed in `ROADMAP.md` "Open items". None blocks Stages R–5.
