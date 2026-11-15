# Guarded View — Roadmap

## 2026-11-14 — Integration branch handoff (`brian/1.5.2-integration`, not pushed, no PR)

- Committed through `21fe5b6` (core 212, web 273, server 55 tests, build and links green): SS2 object
  detector and screen details; viewer-total and audit routes; full HTTP and push client; sign-in with
  device keys, real server by default (`?demo=fake` is the labelled in-memory demo), sender prompt,
  activity view; hook fixes (hidden page, RECORD_SA frame on device, DISPLAYED/CONCEALED); live arrival,
  pending requests rebuilt from the audit log, session renewal; replay harness, `?demo=measure`,
  `DEMO.md`, `npm run demo`. Includes Amaurys's `amaurys/12.4-12.7-updates-integration` by merge.
- Checked live on one laptop, two browser origins, real server: register, send, concealed with the
  camera denied, automatic permit request, sender removes, photo shows, withdraw conceals, activity
  log, live inbox arrival. Not checked: any real camera, any phone, `npm run demo`, `?demo=measure`.
- Interrupted by the usage limit: a server audit found two unauthenticated crashes (`push.ts` socket
  with no error listener; unguarded `new URL` in `router.ts:122` and `push.ts:41`), the inbox returning
  full ciphertext, an audit-log flood, unbounded challenge rows, `npm run demo` failing on a clean
  checkout, and the fake accepting what the server rejects. A fix was in progress and may have left
  **uncommitted, unreviewed** changes in the working tree: review or discard them, do not commit blind.
  The key-path audit and the UI/docs audit did not finish. This file below and `TEST-RECORD.md` results
  are not yet updated for the work above.
- Brian's calls: permit requests are control-only (2026-10-04) against the 2026-09-06 summary/frame
  decision, and the RECORD_SA authoring text still promises a picture; text content cannot be shown by
  the viewer though it can be composed; permit responses are unsigned (server honesty, not cryptography);
  NFR-17 measures 64% web against a 20% target.

## 2026-10-04 — Task 7/8 branch handoff (unmerged)

- Completed: control-only notification and sender-response handlers, wrapped-key broker, real SS1
  gate and unwrap adapter, SS3 wiring, cancellation/authorization/privacy regression tests.
- Base: `amaurys/12.2-12.5-backend-stores` at `9d70d3b`; review as a stacked branch after/with PR #6.
  Earlier entries below describe main before these additions and remain historical evidence.
- Attempted: ordinary Git clone failed with HTTP 403. The authenticated GitHub connector supplied
  the files; the complete baseline tree was verified against upstream `ef951253` before changes.
- Next: teammate review; resolve the control-only versus earlier SA-summary design difference;
  merge backend prerequisites; connect the full UI, device keystore, sender wrapping and offline
  notification replay. No claim of a completed end-to-end phone demonstration or FR-07.


Living workspace: where the build stands, what is next, and the session handoff. Not auto-loaded.
Instructions live in `BLUEPRINT.md`; this file owns the state.

## Index
- [Current focus](#current-focus) — the session handoff. Read first when resuming.
- [Blueprint state](#blueprint-state) — one live line.
- [Milestones](#milestones) — M3–M6 from the proposal, with dates.
- [Open items](#open-items) — decisions waiting on Brian or the sponsor.

## Current focus

**Done 2026-09-06 (Brian + Claude Code session)**
- Repository created and scaffolded: npm workspaces monorepo with `packages/core`, `packages/web`,
  `packages/server`; TypeScript 7, Vite 8, React 19, Vitest 5, Node 24 (`node:sqlite`, native TS).
- HTTPS dev setup proven: `scripts/dev-certs.mjs` generates a mkcert certificate for localhost and
  both LAN addresses; Vite served `https://10.0.0.191:5173` with the right certificate names.
- Server smoke-tested: Node runs `packages/server/src/index.ts` directly, imports the core package
  source through the workspace link, `/api/health` returns the nine restriction types.
- Stage 1 done: restriction model (nine frozen types, validation) and canonical serialization with
  16 passing tests. Stage 2 types done: `assessment.ts`, `decision.ts`, `envelope.ts`, `protocol.ts`.
- CI workflow on push and pull request: typecheck, test, build.
- Docs: this six-doc set, `FORGE.md` (spec), `BLUEPRINT.md` (stages R, 0–10), `TEST-RECORD.md`.

**Approved 2026-09-06:** Brian approved `FORGE.md` and `BLUEPRINT.md` as written.

**Done 2026-09-06, evening session (Claude Code)**
- Certificate confirmed from the laptop side: the authority key id on `certs/dev.pem` matches the
  subject key id of the one mkcert CA in `Cert:\CurrentUser\Root` (thumbprint ending `8C3F`); no
  sandbox CA left in the store; `https://localhost:5173/` trusted from PowerShell.
- `npm run models` fixed (`scripts/fetch-models.mjs` resolved a path the package's exports map
  hides) and run: WASM runtime plus `blaze_face_short_range.tflite` in `packages/web/public/models/`.
- Stage 2 done: `core/src/fakes.ts` (`ScriptedAssessor`, `assessmentWithFaces`), test first, 17
  core tests green, exported from `index.ts`.
- Stage 4 code landed: `web/src/ss2/{camera,faceDetector,location,display,browserAssessor}.ts` and
  `AssessorDemo.tsx` behind `?demo=ss2`. Verified in the desktop browser pane: secure context, tick
  loop every 2 s, camera-denied and location-denied render as such (fail closed), display reads
  `ok (isExtended: false)`, and the detector loads WASM plus model from this origin in ~160 ms.
  Not yet verified: a live face count, obstruction, or `inferenceMs` on any phone.
- `TEST-RECORD.md`: NFR-23 and NFR-24 recorded as pass by inspection; NFR-14 evidence pointer.

**Merged 2026-09-13 (Christopher):** PR #1, SS1 content encryption and decryption
(`core/src/crypto.ts`, 14 tests). Not yet in: key wrapping, device identity, `web/src/ss1/keyGate.ts`.

**Done 2026-09-13 (Brian + Claude Code, branch `brian/1.3.2-evaluation-engine`)**
- Stage 5 core half: `core/src/evaluate.ts` (engine, `countFaces`, `haversineM`, `summarize`) and
  `core/src/viewerMachine.ts` (`reduceViewer`, `effectiveRestrictions`), tests first, exported from
  `index.ts`. Core tests 31 → 107, all green. The M3 SS3 demo is a named test in
  `viewerMachine.test.ts`: faces 1, 1, 2, 1 → `CONCEALED → VISIBLE → VISIBLE → CONCEALED → VISIBLE`.
- The key-ordering contract the Stage 5 hook must satisfy is written at the top of `viewerMachine.ts`.
- Four blueprint changes, approved by Brian before code (DECISIONS.md 2026-09-13): REMOVE of every
  restriction now allows (patent 736); bad location accuracy and missing RECORD_SA frames are UNKNOWN;
  identity and session maximum are checked before the camera.
- Mutation check by hand: 13 injected bugs in the engine and machine, 12 caught, the survivor
  equivalent (a type-narrowing guard).
- `TEST-RECORD.md`: FR-20, FR-21, FR-23, NFR-21, NFR-22 pass; FR-19 partial (SS2 phone half pending).
- `CLAUDE.md` path line corrected to the `EGN 4952C-001 RI Engineering Design 2` folder name.

**Done 2026-09-13, evening (patent conformance; Brian asked that the project follow the patent)**
- Full read of the patent against the plan; four gaps, Brian took the recommended option on each
  (DECISIONS.md 2026-09-13): `MAX_VIEWERS` is a persisted running total; `NO_EXT_RECORDING` is enforced
  from object detection, no longer advisory; `NO_EXT_DISPLAY` needs one built-in, non-extended screen;
  the viewer notifies the sender and asks for removal automatically once per refusal (`isNewRefusal`).
  The key fetch moves to after the first allowing decision.
- Core code in `7cd3e7e`; core tests 107 → 123. Hand mutation check on the new rules: 11 bugs, 10
  caught; the survivor (a missing `isExtended` with one built-in screen passing) got a test in `202e731`.
- `BLUEPRINT.md` re-read stage by stage: Stage 4 gains `objectDetector.ts`, screen details and the
  EfficientDet model fetch; Stage 5 replaces the stale engine sketches with pointers to the landed code
  and has a new hook sketch that marks every ordering-contract point; Stages 6–8 lose the "ask" button,
  gain `reportViewers` and the `viewer_total` column. `CLAUDE.md` restriction table, `FORGE.md`,
  `TEST-RECORD.md` (FR-25 partial, new test names) updated.
- The previous session hit the usage limit mid-way through `BLUEPRINT.md`; this session recovered
  it from the transcript and finished the pass.

**Done 2026-09-20 (Brian + Claude Code, branch `brian/1.3.3-session-controller`, PR #3)**
- Stage 5 finished: `web/src/ss3/useViewerSession.ts` (the tick loop) and `web/src/ss3/audit.ts`,
  tests first. `packages/web` gained Vitest with jsdom; web tests 0 -> 28, core unchanged at 123.
- The hook shipped as the blueprint sketch wrote it, with every numbered point of the ordering
  contract marked in the code and a named test for each. The M3 SS3 demo now runs through the hook
  as well as through the reducer: faces 1, 1, 2, 1 gives `CONCEALED -> VISIBLE -> VISIBLE ->
  CONCEALED -> VISIBLE`, and the object URL is gone on the concealing tick, not after it.
- **The Stage 3 blocker was answered rather than waited on** (DECISIONS.md 2026-09-20).
  `web/src/ss3/keyGate.ts` is SS3's port onto SS1's gate: the blueprint's Stage 3 signatures as a
  `KeyGate` interface, the four functions re-exported so the hook's call sites are unchanged, and a
  default that refuses to release. Nothing was written into `ss1/` and Stage 3 is not marked done.
  When Christopher's file lands, one line in my folder points the default at it and the compiler
  checks his signatures against the contract.
- Hand mutation check: 20 injected bugs across the five contract points and the audit module, 17
  caught. Two rounds; the first caught 16 and the two new tests it prompted (no re-asking after a
  denial, and a permit arriving mid-release) caught one more and are worth having on their own.
  The three survivors are equivalent under the current control flow, not gaps:
  the epoch bump and the epoch/state re-check on a late release are unreachable today, because ticks
  are sequential and the only external exits from VISIBLE are `REVOKED` and `CLOSE`, which already
  fail `live()`; they stay as insurance if a non-terminal exit is ever added. Moving `conceal()`
  below `dispatch()` changes nothing because React batches updates from async code, which the
  mutation run proved directly: the gate still read `VISIBLE|blob:1` out of the committed DOM.
- `TEST-RECORD.md`: FR-22, NFR-02, NFR-09 pass; FR-23 and NFR-22 extended; FR-16, FR-17, FR-24,
  NFR-10, NFR-11, NFR-12 and the rest of FR-25 recorded as partial with the reason. FR-16 and NFR-11
  are deliberately not a pass: the key path is standing in for Stage 3.
- Repo hygiene: the 20 September `CLAUDE.md` path correction committed on its own, `dev.log`
  gitignored.

**Merged 2026-09-20:** PR #2 (evaluation engine and state machine) and PR #3 (session controller,
tick loop, audit), in that order, both into `main`, CI green on the merge commit. Brian's call to
merge them without a teammate review: PR #2 had been open a week with nobody looking at it and PR #3
stacked on it, so waiting longer would have stalled Stage 6 as well. From 2026-10-04 that is the
standing rule: PRs merge on green CI with no review wait (CLAUDE.md, Working rules).

**Teammate state, checked on the remote 2026-09-20:** nothing new since 13 September. Christopher's
PR #1 is still his only contribution; key wrapping, `keystore.ts` and `keyGate.ts` are open. Amaurys
pushed a branch name, `amaurys/tls_token_auth_imp`, with no commits on it. Fergie has pushed
nothing, so Stage 4's `objectDetector.ts` and the screen details are still outstanding. All four are
collaborators on the repo, so the invite step is done.

**Certificate state (laptop resolved 2026-09-06; phone pending):** `openssl verify` passes and
Windows trusts `https://localhost:5173/`. Remaining: install `certs/rootCA.pem` on the S23 Ultra
(README, "HTTPS for the phone") and open `https://10.0.0.191:5173/?demo=ss2` from the phone.

**Done 2026-10-04 (Brian + Claude Code, branch `brian/11.3-secure-renderer`)**
- WBS 11.3: `web/src/ss3/SecureRenderer.tsx`, tests first. The overlay is the default; the `<img>`
  exists only while the state is VISIBLE with an object URL, so concealing removes it in the same
  render. No drag, context menu, selection or touch callout; a hidden page or lost focus takes the
  image off screen and sends a disallowing decision. Images only (DECISIONS.md 2026-10-04).
- `?demo=ss3` (`RendererDemo.tsx`): scripted faces 1, 1, 2, 1 through the real hook and renderer,
  with a labelled demo gate that does no decryption. Checked in the desktop browser pane: visible,
  then concealed and automatically asking the sender on the two-face tick. Screenshots in the ED2
  folder, `Weekly Reports/Screenshots/2026-10-04/`.
- Web tests 28 -> 39, core 123 and server 1 unchanged. Hand mutation check: 14 injected bugs in the
  mount condition, hardening and page-hidden path, 14 caught.
**Done 2026-10-04 (Brian + Claude Code, branch `brian/13.1-e2e-single-device`)**
- PR #7 (WBS 11.3 renderer) merged to `main`, CI green. From today PRs merge on green CI with no
  review wait.
- WBS 13.1, first slice: `?demo=e2e` (`web/src/ss3/E2EDemo.tsx`) runs the real pipeline on one device.
  It encrypts a bundled sample with AES-256-GCM under `NUM_VIEWERS 1` (restriction set as AAD) and
  keeps only the ciphertext. The real camera and BlazeFace feed the real hook, and the content is
  decrypted only after an allowing decision, by the labelled demo gate `web/src/ss3/localKeyGate.ts`
  (DECISIONS.md 2026-10-04). The status strip shows state, camera status, face count, the last
  decision's reason, `inferenceMs` and what was sent to the sender.
- Checked live on the laptop webcam in Chrome: one face shows the photo (`inferenceMs` 10–21);
  a second face (a photo held up on a phone) gives TOO_MANY_FACES, conceals and asks the sender
  automatically; a covered lens conceals (via NO_FACE); camera blocked or failing conceals; a
  background window goes `stale` and conceals. Screenshots in the ED2 folder,
  `Weekly Reports/Screenshots/2026-10-04/`.
- Web tests 39 -> 47 (8 local-gate tests); core 123 and server 1 unchanged. Hand mutation check on
  the local gate: 9 bugs, 8 caught, the survivor equivalent (`canonicalize` validates the set too).
- Teammate branches since 27 September, none merged: Amaurys pushed `amaurys/12.1-api-gateway`
  (gateway with TLS and token auth, 27 Sep), `amaurys/10.1-10.2-compose-flow` (composer UI,
  restriction builder and pre-send summary, 27 Sep, plus an unrelated "game library" commit and its
  revert on 4 Oct) and `amaurys/12.2-12.5-backend-stores` (identity service, encrypted package store,
  revocation, routes through the gateway, 4 Oct). Nothing from Christopher or Fergie.
**Next-session start sequence**
1. Read the workspace `CLAUDE.md` two folders up (loads automatically), then this file, then
   `BLUEPRINT.md`. `CLAUDE.md` here has "Where this repo sits" for orientation.
2. `openssl verify -CAfile certs/rootCA.pem certs/dev.pem` must print OK (the CA in
   `Cert:\CurrentUser\Root` has thumbprint ending `8C3F`); if not, re-run `npm run certs` from
   Brian's own terminal.
3. `git status`, `npm run check`, confirm green before touching anything. Core is 123 tests, web 28,
   server 1.

**Next steps, in order**
1. Chase the two blocking hand-offs, both a week old with no date: Christopher's `keyGate.ts`,
   `keystore.ts` and key wrapping (Stage 3), and Fergie's `objectDetector.ts` plus the `screens`
   array in `display.ts` (Stage 4). Until Stage 3 lands, SS3 runs against its port and the app cannot
   display; until Stage 4 lands, `NO_EXT_RECORDING` and `NO_EXT_DISPLAY` are UNKNOWN and conceal.
   Neither is something for SS3 to work around.
2. Phone: install `certs/rootCA.pem` on the S23 Ultra, open `https://10.0.0.191:5173/?demo=ss2`,
   Start -> permission prompt -> face count 1, then 2 with a second person, cover the lens ->
   `obstructed`. Screenshot for the weekly report. That closes Stage 4's verification.
3. Stage R measurement on the weakest phone with the demo screen (`RESEARCH-notes.md`), Fergie
   recording; refines `FRAME_WIDTH`, the tick interval and `faceScoreThreshold`, and gives NFR-02 and
   NFR-10 their measured numbers.
4. Stage 6 (Amaurys) is now unblocked on SS3's side: `useViewerSession`, `audit.ts` and `SecureRenderer` are the
   interfaces the viewer screen wires to; `Viewer.tsx` mounts `SecureRenderer` rather than rendering the content itself. Tell him the hook takes the assessor, the API and an
   `unwrap` function, and that there is no ask button.
5. Stages 3, 7 by owner (Christopher, Christopher + Brian). Stage 8 needs Stages 3, 6 and 7 together.

**Open / needs user** — see [Open items](#open-items).

**Gotchas**
- `certs/` is gitignored; every developer runs `npm run certs` on their own machine, **from their own
  terminal**. The Claude desktop app virtualizes `AppData\Local`, so a mkcert CA created from inside a
  Claude session is invisible to the real machine (hit on 2026-09-06: two CAs, dev cert untrusted).
- Model binaries are gitignored; `npm run models` fetches them.
- `exactOptionalPropertyTypes` is on: spread optional config keys conditionally.
- Core uses the `webworker` lib for `crypto` and `TextEncoder` types; never add `dom` to core.
- `packages/web` tests run under jsdom with its own `vitest.config.ts`; the app's `vite.config.ts`
  reads the mkcert files and is not used by the test run. Hook tests need
  `IS_REACT_ACT_ENVIRONMENT` and fake timers that leave `MessageChannel` alone, or React never commits.
- After the class folder rename, `node_modules/@guarded-view/*` junctions still pointed at the old
  path and web/server typecheck failed with "Cannot find module '@guarded-view/core'". `npm install`
  relinks them (hit 2026-09-13). Any folder move needs the same.

**Git** — `main` at the PR #7 merge (WBS 11.3), CI green; WBS 13.1 is the next PR. Remote `origin` = `https://github.com/BrianZodd/guarded-view`
(private). CI runs on every push and pull request.

## Blueprint state

Blueprint: `BLUEPRINT.md` — stages 0, 1, 2, 5 done and merged to `main`, plus the SS3 renderer (WBS 11.3) and the single-device slice of Stage 8 (WBS 13.1, `?demo=e2e`); Stage 4 code landed, phone verification pending; Stage 3 content crypto merged, key wrapping and key gate pending, with SS3 running against a port until it lands; next: Stage 3 and Stage 4's additions from their owners, Stage 4 phone check, Stage R, Stages 6, 7.

## Milestones

From the proposal, section 6.3, dated for the fall calendar. Fall classes end Fri 4 Dec 2026.

| ID | Milestone | Target | Proof |
|---|---|---|---|
| M3 | Each subsystem demos independently | Fri 23 Oct 2026 | four demos, each against its own interface with the other three absent |
| M4 | End-to-end integration | Fri 13 Nov 2026 | a protected send opens on a second physical device and conceals when a second person appears |
| M5 | System test against the SRS | Fri 27 Nov 2026 | every requirement in `TEST-RECORD.md` has a recorded result, including measured false accept rate |
| M6 | Showcase demo and final report | by Fri 4 Dec 2026 | live demonstration build plus final report |

Weekly progress reports: due Mondays 5 PM, PDF, report date is the Monday of the week reported.
The first fall report covers Mon 31 Aug – Sun 6 Sep and is due Mon 7 Sep 2026.

## Open items

1. **NO_EXT_DISPLAY on Android.** Neither `screen.isExtended` nor `getScreenDetails()` exists on
   Android Chrome, so the verdict is UNKNOWN → conceal, and the automatic permit request lets the
   sender remove it (claim 1 step 5(ii)). Advisory is off the table after the patent pass. Tell the
   sponsor; mirroring and casting are undetectable from the web on any platform.
2. **Zero faces.** Current behaviour: no face in frame → UNKNOWN → conceal ("we cannot see you").
   Defensible under FR-21 but will frustrate a recipient who glances away. Tune in Stage R.
3. **VIEW_TOGETHER deferred.** Tell the sponsor it is authored and bound but never satisfied in
   this release because it requires face recognition. Ask whether that is acceptable for M6.
4. **Teammate GitHub usernames** are needed for the invite (README, "Collaborators").
5. The ED2 course `README.md` in Brian's academic folder still says React Native on mobile.
   Brian to update that sentence himself; it is his file.
6. **SRS vs build on NO_EXT_RECORDING.** SRS 1.2 called it advisory; the build now enforces it per
   claim 9. Tell the sponsor at the next meeting.
7. **Text content in the renderer.** Images only today. `text/*` from an object URL needs a
   sandboxed iframe (no hardening reaches inside it) or decoding into React state (breaks FR-16).
   Brian to choose, or keep text out of the first release.
8. **Hidden page keeps plaintext in memory.** The renderer hides and conceals once, but the next tick
   can release again while the tab is still hidden. Fix in the hook: skip `release` while
   `document.visibilityState === 'hidden'`. Seen live 2026-10-04: in Chrome a background window stops
   sending camera frames, so the next tick reads `stale` and conceals anyway; not a guarantee.
9. **SS2 picks the wrong camera on some laptops (Fergie).** `ss2/camera.ts` asks only for
   `facingMode: 'user'`; on Brian's laptop that lands on a virtual "Camera Share" device that fails
   with `NotReadableError`, so the assessor reports `absent` while the real webcam is free. Fix:
   on `NotReadableError`, try each `videoinput` by `deviceId`. Worked around by picking the real
   sensor in Chrome's camera setting.
10. **Covered lens is not reported as `obstructed` (Fergie).** A finger lets enough light through
    that mean brightness stays above `OBSTRUCTED_LUMA` (20); the content still conceals through
    NO_FACE. Tune the threshold in Stage R, or accept NO_FACE as the path.
11. **Stage 8 still needs, before the two-device round trip (M4, 13 Nov):** Stage 3 from Christopher
    (key wrapping, `ss1/keystore.ts`, `ss1/keyGate.ts`, then the one-line switch in
    `ss3/keyGate.ts`); Stage 6 from Amaurys merged (`ui/Viewer.tsx` mounting `SecureRenderer`,
    `SenderPrompt`, `api.ts`; his compose branch is pushed, not merged); Stage 7 merged (his gateway
    and stores branches, plus Christopher's key release broker and the push channel). Then
    `localKeyGate.ts` and `?demo=e2e` retire.

## Session handoff — 2026-10-25 (Fergie)

- Completed: 14.2 account restriction checks with confident-single-viewer enforcement; local M9
  key-release gate; identity/key status in the SS2 demo; automated evidence in `TEST-RECORD.md`.
  Resolved conflicts with main at `a605f6b`; uses the shared `evaluate.ts` rules rather than a second engine.
- Validation: `npm run check` passed (153 core tests, 47 web tests, 1 server test, all typechecks, production build; documentation links pass).
- Not completed: authenticated broker key delivery and SS1 wrapping/key-gate integration are absent from this
  checkout; live camera/screenshots have not been verified in this session.
- Next: connect SS1 key acquisition through `createKeyReleaseGate`, run the manual demonstration
  in the test record, and complete authenticated end-to-end verification before claiming full M9.
