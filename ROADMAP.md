# Guarded View — Roadmap

Living workspace: where the build stands, what is next, and the session handoff. Not auto-loaded.
Instructions live in `BLUEPRINT.md`; this file owns the state. The dated history through 2026-10-25 is in
`ARCHIVE.md` ("Roadmap history, 2026-09-06 to 2026-10-04" and the handoffs around it).

## Index
- [Current focus](#current-focus) — the session handoff. Read first when resuming.
- [Blueprint state](#blueprint-state) — one live line.
- [Milestones](#milestones) — M3–M6 from the proposal, with dates.
- [Open items](#open-items) — decisions waiting on Brian or the sponsor, known limits, and what the integration branch closed.

## Current focus

**2026-12-06 — UI/UX pass after the first demo's feedback** (branch `brian/1.5-ui-polish-security-levels`).
Step 3 of compose is now three security levels (Basic, Sensitive, Classified) with the per-feature switches
under "Advanced" (`DECISIONS.md` 2026-12-06), and every screen was restyled: a bottom tab bar on phones, a
photo drop zone, person cards, level badges in the inbox and viewer, an icon list on the consent step and a
sticky Back/Next bar. Checked in the Browser pane on `?demo=fake` at desktop and 375 px widths (send as
Classified, receive, consent screen). Not checked: a real phone, the real server sign-in flow.

**2026-11-15 — integration branch `brian/1.5.2-integration`** (Brian + Claude Code session, 2026-11-14 and
2026-11-15). HEAD `68e566c`, built on `main` at `8eed36f`. No `origin/brian/1.5.2-integration` ref exists in
this checkout and no PR is open. Commit list: `git log --oneline 8eed36f..HEAD`.

Done
- SS2: the EfficientDet-Lite0 object detector for `NO_EXT_RECORDING` (`ss2/objectDetector.ts`) and the
  screen list for `NO_EXT_DISPLAY` (`ss2/display.ts`), `f220a3f`.
- Server: viewer-total route, audit read and open-requests route (`40e8b68`, `644359c`). Hardening after an
  audit (`644359c`): no client socket frame or request target can end the process, the inbox lists
  summaries without ciphertext, repeats in the audit log are merged within a minute, challenges are
  bounded, and a recipient holds at most 64 live packages.
- Client: the full HTTP and WebSocket client (`40e8b68`); sign-in with device keys and the real server as the
  default, `?demo=fake` as the labelled in-memory demo, the sender prompt, the activity view and the push
  hub (`6cffe72`); live package arrival, pending requests rebuilt from the audit log and session renewal
  with device keys (`a822ba2`); photos only, a retried send reuses the sealed package, interrupted
  registration finishes by sign-in, restriction wording matches the engine, labelled controls (`a3e366f`).
- Hook and access: a hidden or unfocused page never releases, DISPLAYED and CONCEALED are reported, the viewer
  total is retried (`34f11a1`); sender answers compose and are numbered (`composePermit`), a check that
  stalls past 3000 ms conceals, a lost session is signalled (`68e566c`).
- Permit requests carry the situation summary and, under `RECORD_SA` with the recipient's consent, one
  frame. This restores the 2026-09-06 decision; `DECISIONS.md` records it as pending Brian's confirmation
  because Christopher's 2026-10-04 variant was control-only (`68e566c`).
- Measurement and demo: the replay harness on synthetic fixtures, the `?demo=measure` screen,
  `npm run measure:size`, `DEMO.md` and `npm run demo` (`21fe5b6`, `9b8e288`).
- Amaurys's branch `amaurys/12.4-12.7-updates-integration` merged (`87fa7e4`): his `2d1420c` keeps the
  sender's permit answer per recipient and applies it on open (WBS 12.4, FR-24), and `6e2ab4f` adds the
  backend integration tests for events, permits, key release and revocation (WBS 12.7).
- Tests at `68e566c` with `GV_TEST_CA` set: core 249, web 323, server 82 (0 skipped), all passing; typecheck
  and production build pass. `scripts/` has 5 more tests that `npm test` does not run (`node --test
  scripts/demo.test.mjs scripts/christopher/score-trials.test.mjs scripts/christopher/device-flow.test.mjs`);
  they pass.

Checked live on 2026-11-14, one laptop, two browser origins, the real server with a scratch database:
registered two accounts; composed and sent a photo under `NUM_VIEWERS`; the recipient stayed concealed with
the camera denied; the permit request reached the sender automatically; the sender removed the restriction
and the photo decrypted and showed; the sender withdrew and it concealed at once; the activity view listed
each step; sign-in survived a reload; a second package arrived in the open inbox without navigation. Checked
again on 2026-11-15 at `68e566c`, same setup: the permit request showed its situation summary on the sender
prompt, "Keep it locked" left the recipient concealed, and after a reopen "Remove all restrictions" showed the
photo. That is all that was checked live.

Not checked: any real camera or face count in the integrated app, any phone, a second physical device,
`npm run demo` over TLS on the LAN, the `?demo=measure` screen in a browser, the Window Management
permission prompt, session expiry against a real expired token. M4's proof as written below (a second
physical device, concealing when a second person appears) is therefore not met.

Next, in order
1. Brian's calls in [Open items](#open-items), first the summary and frame on permit requests.
2. Open a PR for this branch. PRs merge on green CI with no review wait (`CLAUDE.md`, Working rules).
3. The phone run: trust the mkcert root CA on the phone, `npm run demo`, then `DEMO.md` scenes 1 to 4 with a
   real second person. That is M4's proof and the first real face count in the integrated app.
4. Open `?demo=measure` in a browser, then measure on the phone with Fergie recording, for NFR-01, NFR-07,
   NFR-08 and NFR-10. No measured number exists yet.
5. `TEST-RECORD.md` for M5 (27 Nov): blank rows are human measurements or reviews; each needs its run.

**Next-session start sequence**
1. Read the workspace `CLAUDE.md` (loads automatically), this file, `DECISIONS.md` from 2026-11-14, then
   `DEMO.md`. `CLAUDE.md` here has "Where this repo sits".
2. `git status`, then `npm run check`. The TLS test needs the mkcert root CA: set `GV_TEST_CA` to the absolute
   path of `certs/rootCA.pem` (`npm run certs` does not write that file and no script here does; Brian's copy
   is a copy of `rootCA.pem` from the folder `mkcert -CAROOT` prints). Expected: core 249, web 323, server 82.
   With no certificate (CI) the server run is 81 passing and 1 skipped.
3. If `certs/dev.pem` is not trusted, re-run `npm run certs` from Brian's own terminal.

**Gotchas**
- `certs/` is gitignored; every developer runs `npm run certs` on their own machine, **from their own
  terminal**. The Claude desktop app virtualizes `AppData\Local`, so a mkcert CA created from inside a
  Claude session is invisible to the real machine.
- Model binaries are gitignored; `npm run models` fetches them.
- `exactOptionalPropertyTypes` is on: spread optional config keys conditionally.
- Core uses the `webworker` lib for `crypto` and `TextEncoder` types; never add `dom` to core.
- `packages/web` tests run under jsdom with its own `vitest.config.ts`; the app's `vite.config.ts` reads the
  mkcert files and is not used by the test run. Hook tests need `IS_REACT_ACT_ENVIRONMENT` and fake timers
  that leave `MessageChannel` alone, or React never commits.
- Any folder move leaves `node_modules/@guarded-view/*` junctions pointing at the old path; `npm install`
  relinks them.

**Git** — `main` at `8eed36f` (PR #16, every member merges their own PR). The branch above is `68e566c`,
local. Remote `origin` = `https://github.com/BrianZodd/Guarded_View.git` (private); CI runs typecheck, test
and build on every push to `main` and every pull request, with no certificate, so the TLS test is skipped.

## Blueprint state

Blueprint: `BLUEPRINT.md` — stages 0 to 2 and 5 done on `main`; the Stage 3 key gate and keystore (Christopher)
and the Stage 6 viewer and inbox (Amaurys) are on `main`; the Stage 7 server routes and the Stage 8 integration
were finished on this branch and checked on one laptop only; Stage 9 tooling is built (`?demo=measure`, replay
harness) with no measured numbers; Stage 10 `DEMO.md` is written and has not been rehearsed on a phone.

## Milestones

From the proposal, section 6.3, dated for the fall calendar. Fall classes end Fri 4 Dec 2026.

| ID | Milestone | Target | Proof |
|---|---|---|---|
| M3 | Each subsystem demos independently | Fri 23 Oct 2026 | four demos, each against its own interface with the other three absent |
| M4 | End-to-end integration | Fri 13 Nov 2026 | a protected send opens on a second physical device and conceals when a second person appears |
| M5 | System test against the SRS | Fri 27 Nov 2026 | every requirement in `TEST-RECORD.md` has a recorded result, including measured false accept rate |
| M6 | Showcase demo and final report | by Fri 4 Dec 2026 | live demonstration build plus final report |

Weekly progress reports: the report date is the Sunday it is due, the closing day of the Mon–Sun week; reports
before 20 Sep 2026 used the Monday (workspace `CLAUDE.md`, "Engineering Design 2"). The first fall report
covered Mon 31 Aug – Sun 6 Sep and was due Mon 7 Sep 2026.

## Open items

**Waiting on Brian**
1. **Summary and frame on permit requests.** Built as the 2026-09-06 decision (summary always, one frame only
   under `RECORD_SA` with consent); Christopher's 2026-10-04 variant was control-only. `DECISIONS.md`
   2026-11-14 records it as pending: confirm it, or revert to control-only and fix the `RECORD_SA` authoring
   text, the consent screen and the sender prompt, which all promise the picture.
2. **Text content.** Compose offers photos only and the viewer shows images only. Showing text needs a
   sandboxed iframe (no hardening reaches inside it) or decoding into React state (breaks FR-16); or text stays
   out of this release. Markers: `ui/ContentStep.tsx`, `ui/Viewer.tsx`, `ss3/SecureRenderer.tsx`.
3. **Permits are not signed by the sender's device key.** A compromised server could forge a permit response.
   The server is trusted not to decide; it is not cryptographically prevented from it. Signing would close it.
4. **The 3000 ms watchdog bound against NFR-09's wording.** A stalled check conceals after 3000 ms and the loop
   keeps ticking, so content can rest on a decision up to TICK_MS plus 3000 ms (5 s) old; a strict 3 s would
   need a 1 s bound, which conceals on a slow phone (`DECISIONS.md` 2026-11-14).
5. **Which false-accept rule goes in the test record.** `core/src/measure.ts` and the `?demo=measure` screen
   count NFR-07 only over refusal situations with an unauthorized viewer present and report the rest per
   situation; `scripts/christopher/score-trials.mjs` counts every trial expected to be denied. Same trials,
   different figures.

**Still open**
6. **`NO_EXT_DISPLAY`.** `UNKNOWN` on Android Chrome (no screen API); mirroring and casting are undetectable from
   a web page on any platform. On a desktop it needs the Window Management permission, asked for at the
   consent step; that prompt has not been seen. Tell the sponsor.
7. **`NO_EXT_RECORDING`.** SRS 1.2 called it advisory; the build enforces it per claim 9, with the detector
   now built. Not yet run on a phone; its accuracy is unmeasured. Tell the sponsor.
8. **`VIEW_TOGETHER` deferred.** Authored and bound, never satisfied, because it needs face recognition. Ask
   the sponsor whether that is acceptable for M6.
9. **`ALLOW_PEOPLE` and `DENY_PEOPLE` are by signed-in account plus a face count**, not face recognition.
10. **Zero faces conceals** ("We cannot see you"). Defensible under FR-21 but frustrating when a recipient looks
    away; tune in Stage R.
11. **Covered lens is not reported as `obstructed`** (Fergie, 2026-10-04): a finger keeps the mean brightness
    above `OBSTRUCTED_LUMA` (20) and the content conceals through `NO_FACE`. Tune or accept `NO_FACE`.
12. **SS2 camera choice on laptops with a virtual default camera.** `ss2/cameraSelect.ts` (Fergie, on `main`)
    now falls back by `deviceId`; the test passes, and the check on Brian's laptop is still pending.
13. **Browser storage is not a hardware keystore (FR-07).** Clearing site data loses the device identity;
    browser memory cannot be guaranteed wiped after a conceal (`nova:` markers in `ss1/keystore.ts`,
    `ss1/keyGate.ts`).
14. **A withdrawal or a sender's answer takes effect on a device when its connection returns.** Open content stays
    under the on-device checks meanwhile (`DECISIONS.md` 2026-11-14).
15. **A permit request that arrives while the sender is offline is rebuilt from the audit log** without its
    summary or picture; the sender prompt says so.
16. **Registration is open and not rate-limited** (`nova:` marker in `server/src/auth.ts`), and any account can
    fill another's 64 live inbox slots.
17. **A recipient's wrapping key is trusted as the server lists it**, with no fingerprint comparison between
    people (`nova:` marker in `ui/identityLinker.ts`).
18. **NFR-17.** `npm run measure:size` at `68e566c`: "web share, all lines: 11796 / 18521 = 63.7%"; "web share,
    excluding tests: 6699 / 9605 = 69.7%"; "Target: <= 20%". Its rule: "git ls-files packages, extensions ts
    tsx js mjs css html, lines = newline count."
19. **M4 proof** (second physical device, concealing when a second person appears): not run.
20. **`ss3/localKeyGate.ts` and `?demo=e2e`** are still in the tree; their `nova:` marker says to retire them
    once the real round trip is demonstrated on two devices.

**Closed since 2026-10-04** (old numbering in `ARCHIVE.md`, "Open items as they stood on 2026-10-04")
- Hidden page keeps plaintext in memory (old 8): the hook never releases while the page is hidden or the
  window unfocused (ss3 hook, `34f11a1`; test "NFR-11: a page hidden from the start never fetches the key or releases").
- Stage 8 prerequisites (old 11): Christopher's key gate and keystore and Amaurys's viewer and inbox are on
  `main`; the real SS1 gate is the default in `ss3/keyGate.ts`; the server routes and client the round trip
  needs came with `40e8b68`, `6cffe72` and `a822ba2`.
- Teammate GitHub usernames (old 4): all four are collaborators on the remote (checked 2026-09-20).
- ED2 course `README.md` still saying React Native (old 5): searched 2026-11-15, no mention remains.
