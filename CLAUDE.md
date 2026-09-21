# Guarded View — project memory

Senior design project P18, FAU EGN 4950C Engineering Design 2, Fall 2026, Group 4. Privacy-preserving
content sharing with situational-awareness access control. Implements **U.S. Patent 11,055,437 B2**
(Kalva, Kommireddy; assigned to FAU). Sponsor: Dr. Hari Kalva, FAU EECS.

## Index
- [Where this repo sits](#where-this-repo-sits) — the Academic Endeavors workspace around it and the rules that come with it.
- [What this is](#what-this-is) — one paragraph, and where the requirements live.
- [Invariants](#invariants) — the non-negotiables. Read before any plan.
- [Team and ownership](#team-and-ownership) — who owns which subsystem and package folder.
- [Stack](#stack) — decided. Versions and why.
- [Layout](#layout) — the monorepo.
- [The patented method](#the-patented-method) — the five steps of claim 1 and the two loops.
- [Restriction status](#restriction-status) — the nine types and how honestly each is implemented.
- [Glossary](#glossary) — canonical words.
- [Working rules](#working-rules) — commits, branches, weekly-report hygiene.
- [Documentation system](#documentation-system) — the six docs and the temporary ones.

## Where this repo sits

This repo is a folder inside Brian's school workspace, `Academic_Endeavors/`, which is connected to
Claude Cowork and holds his real coursework, not a scratch copy. Its `CLAUDE.md` and `README.md` (two
levels up from the class folder) are in force here and load automatically; the short version:

- Path: `Academic_Endeavors/Academic Workspace/Current Classes/EGN 4952C-001 RI Engineering Design 2/Guarded_View/`.
  The class folder around it was flattened on 20 September 2026 and no longer uses ED1's numbered
  scheme. It now has `Assignments/` (one folder per module), `Course Materials/`, `Weekly Reports/`,
  `Guarded View Resources/` and this repo. There is no `04_Project_P18_GuardedView/` any more — the
  whole class is Guarded View, so the wrapper said the same thing twice.
- **Code lives here. Course deliverables do not.** Weekly reports go in `Weekly Reports/` as
  `YYYY-MM-DD-Progress-Report-Grp-4.pdf` (date = the Monday of the week reported). Course documents go
  in `Assignments/` under the module they belong to, with the source .docx, the local render and the
  submitted PDF kept together. Never save a deliverable at a folder root or in this repo.
- **Never delete anything in the workspace; ask before moving or renaming in bulk.** Inside this repo
  normal git hygiene applies, but the folders around it are Brian's filing system.
- ED1 (Summer 2026) is closed and graded: `Academic Workspace/FAU Classes/2026 Summer/Engineering
  Design 1/`. Read from it (SRS, proposal with WBS and milestones, patent, report rubric); never write.
- The Cowork briefing that started this build is
  `Guarded View Resources/ClaudeCode_BuildBriefing_P18_GuardedView.md`. Where it
  disagrees with this file or `DECISIONS.md`, this repo wins; the briefing predates the stack decisions.
- Anything written as Brian's own submission follows `Resources/WritingStyle_Reference.md` at the
  workspace root (that folder was `90_Templates/` until 20 September 2026): casual first person, plain
  words, no bullet lists inside prose. Never draft another group member's task description; the course
  forbids it.
- Brian dictates by voice; read for intent and confirm a mis-heard word only when it changes the action.

## What this is

The sender attaches viewing restrictions to content, encrypts it on their own device with the
restrictions bound into the ciphertext, and sends it. The recipient's device reads the restrictions,
checks its own surroundings with its own sensors, and decrypts into memory only while every
restriction is satisfied. It re-checks every 2 seconds for as long as the content is on screen. When
a restriction is not satisfied the recipient may ask the sender to unlock it; the sender sees a
summary of the situation and decides. Doubt always resolves to concealing.

Requirements are FR-01..FR-25 and NFR-01..NFR-25 in the SRS. Requirement text lives in
`TEST-RECORD.md` here; the SRS PDF and the proposal (WBS, milestones) are in Brian's ED1 folder,
`Academic Workspace/FAU Classes/2026 Summer/Engineering Design 1/`, under
`Assignments/Module 8 - Project Design and SRS/` and `Assignments/Module 12 - Main Project Proposal/`.
The patent PDF is in that folder's `Guarded View Resources/`. **Do not modify anything in the ED1 folder.**

## Invariants

1. **The patent is the spec of record (NFR-04).** Where SRS, briefing or judgement conflict with
   the patent, the patent wins and the conflict is flagged to Brian. Never resolve one silently.
2. **Fail closed.** No path where uncertainty produces display. `UNKNOWN` verdicts conceal
   (FR-21, NFR-09, NFR-21, NFR-22).
3. **SS2 never sees content; SS3 never sees a frame.** The `SituationalAssessment` structure in
   `packages/core/src/assessment.ts` is the only thing that crosses that boundary (NFR-13).
4. **Camera data stays on the device (NFR-23, NFR-24)** except: `RECORD_SA` is set by the sender
   AND the recipient consented at open time. Then one low-resolution frame may travel with a
   permit request. Nothing else, ever.
5. **Plaintext exists only in recipient memory (FR-16, NFR-11).** Never in React state, a store,
   IndexedDB, the cache, or a log. Content keys are non-extractable `CryptoKey`s.
6. **The server stores and routes; it never decides.** It holds ciphertext, plaintext
   restrictions, wrapped keys and the audit log. It never holds a usable content key.
7. **Frozen identifiers.** The nine restriction type strings in `RESTRICTION_TYPES` and the
   canonical serialization in `canonical.ts` are frozen. Changing either invalidates every
   encrypted package and every progress report that cited them.
8. **Never fake the demo.** No always-pass detector, no simulated enforcement of
   `NO_EXT_RECORDING`, no hardcoded happy path. Honest gaps are written down.
9. **Never invent project facts.** Not requirements, sponsor decisions, meeting outcomes, or what a
   teammate did. Weekly reports are graded on real completed work.
10. **Tag commits and tests with the FR/NFR they serve.** M5 needs a recorded result for all fifty.
11. **No AI-disclosure footers or "generated with" boilerplate** in source or documents.
12. **Every security-relevant decision is explainable out loud** by the team member who owns it.
    M3 and M6 are live Q&A with faculty and the sponsor.

## Team and ownership

| Person | Subsystem | Owns in this repo |
|---|---|---|
| Brian Gomez (lead, PM) | SS3 Policy and Access Decision, integration | `packages/core/src/evaluate.ts`, `viewerMachine.ts`, `packages/web/src/ss3/`, this doc set, CI |
| Christopher Naraysingh | SS1 Content Protection and Key Management | `packages/core/src/crypto.ts`, `packages/web/src/ss1/`, server key release broker |
| Fergie Bermudez Goumachvili | SS2 Situational Assessment | `packages/web/src/ss2/` |
| Amaurys Rodriguez | SS4 Client Application and Interface | `packages/web/src/ui/` |

WBS numbers from the proposal: 1.1.x Christopher, 1.2.x Fergie, 1.3.x Brian, 1.4.x Amaurys,
1.5.x integration (Brian coordinating). `BLUEPRINT.md` maps each stage to its WBS lines.

## Stack

Decided 2026-09-06 (`DECISIONS.md` → 2026-09-06). Everything runs on Brian's laptop and the team's
phones. No hosted backend, no Supabase, no Firebase, no React Native.

- **TypeScript 7** everywhere. Node **24** runs the server's `.ts` directly (type stripping), so
  the server has no build step. `erasableSyntaxOnly` keeps the code Node-runnable: no `enum`,
  no `namespace`, no parameter properties.
- **Client:** React 19 + Vite 8, one web app for Chrome on Android and desktop Chrome (NFR-16).
  Web manifest for Add to Home Screen; **no service worker** (see DECISIONS).
- **Vision:** `@mediapipe/tasks-vision` FaceDetector, BlazeFace short-range, WASM + GPU delegate,
  served from `packages/web/public/models/` so the demo needs no internet.
- **Crypto:** Web Crypto only. AES-256-GCM with the canonical restriction set as additional
  authenticated data (FR-09). RSA-OAEP key wrapping per recipient. ECDSA P-256 device identity.
- **Server:** Node `http` + `ws` + `node:sqlite`. No framework. HTTPS via **mkcert**.
- **Tests:** Vitest in `core`, `node:test` in `server`. CI: GitHub Actions on every push.

## Layout

```
packages/core/    platform-free TS: restriction model, canonical form, contracts, crypto,
                  evaluation engine, state machine. lib = es2024 + webworker. No DOM, no Node.
packages/web/     the client. ss1/ ss2/ ss3/ ss4(ui)/ folders mirror the subsystems.
packages/server/  the delivery service. src/index.ts, db.ts, routes.
scripts/          dev.mjs (both servers), dev-certs.mjs (mkcert), fetch-models.mjs
certs/            gitignored. dev.pem + dev-key.pem from `npm run certs`.
```

Commands: `npm run certs` once · `npm run models` once · `npm run dev` · `npm run check`
(typecheck + test + build) · `npm run check-links`.

## The patented method

Claim 1, in order, and every step must be identifiable in code:
1. Receive the information **and its viewing restrictions** at the destination device.
2. Collect situational awareness information on the destination device.
3. Use it to determine whether each restriction is satisfied.
4. **Cause the restriction to be removed by the remote source device** when unsatisfied
   (the permit request and the sender's decision, Fig. 7B/7C). Not optional.
5. Display when (i) satisfied or (ii) removed by the source.

Two loops: Fig. 4 steps 424–428 (re-check while displayed, discontinue when no longer satisfied)
and Fig. 7B/7C (724 prevent → 726 notify source → 728 request + SA info → 730/732 sender sees and
decides → 734 no: stay concealed; yes → 736 new restriction? no → display; yes → 750 evaluate the
new set → 754). The viewer states `CONCEALED / VISIBLE / AWAITING_SOURCE_PERMIT / REVOKED / CLOSED`
in `decision.ts` implement both.

## Restriction status

| Type | Patent | Status | How |
|---|---|---|---|
| `NUM_VIEWERS` | (1), cl. 4 | **real** | faces with score ≥ threshold ≤ max; 0 faces = UNKNOWN |
| `MAX_VIEWERS` | (2) | **real** | running total of viewers (rises in face count), persisted per recipient ≤ max |
| `ALLOW_PEOPLE` | (3), cl. 5 | **real, by account** | viewer's authenticated id ∈ list AND exactly one face |
| `DENY_PEOPLE` | (4), cl. 6 | **real, by account** | viewer's id ∉ list AND exactly one face |
| `VIEW_TOGETHER` | (5), cl. 7 | **deferred** | needs face recognition; always UNSATISFIED; hidden in authoring UI |
| `ALLOWED_LOCATION` | (6), cl. 8 | **real** | haversine with accuracy radius; edge = UNKNOWN |
| `NO_EXT_RECORDING` | (7), cl. 9 | **real (engine); SS2 detector pending** | EfficientDet-Lite0 `cell phone` ≥ threshold = UNSATISFIED; no check = UNKNOWN |
| `NO_EXT_DISPLAY` | (8), cl. 10 | **real on desktop** | one built-in screen and not extended; else UNKNOWN (Android, mirroring invisible) |
| `RECORD_SA` | (9), cl. 11 | **real** | consent-gated; one frame kept for the permit request only |

Identity by account is patent-consistent: col. 5 l. 40 lists email address and numeric identifier
alongside biometrics as ways to identify individuals.

## Glossary

- **Restriction set** — the `RestrictionSet` bound to one package. _Avoid_: policy, rules, conditions.
- **Assessment** — one `SituationalAssessment` from SS2. _Avoid_: scan, reading, snapshot.
- **Verdict** — the engine's answer for one restriction. **Decision** — for the whole set.
- **Conceal** — hide displayed content and drop the plaintext. _Avoid_: lock, blur, hide.
- **Permit request** — the recipient asking the source to remove a restriction (patent 728).
  _Avoid_: override, appeal, unlock request.
- **Revoke** — the sender withdrawing access to a delivered package (FR-24).
- **Package** — one `ProtectedPackage`. _Avoid_: message, file, envelope.
- **Source / destination** are the patent's words for sender device / recipient device.

## Working rules

- `main` is deployable. Work on branches named `<owner>/<wbs>-<slug>`, e.g. `fergie/1.2.2-face-detector`.
  Open a pull request; one other member reviews; CI must be green. This is the branching model
  from WBS 1.5.1 and it is enforced by convention (free private repos cannot enforce it).
- Commit messages: `<area>: <what> (FR-xx, NFR-yy)`. Small commits, one task each. Each commit is
  a line of evidence for that week's progress report.
- Tests are named after the requirement they prove where one applies.
- Deliberate shortcuts carry `// nova: <ceiling> — <upgrade path>`. `grep -r "nova:"` is the ledger.
- Comments state the invariant or the why, one to three lines. History goes to git and DECISIONS.md.
- End of every work session: a plain list of what was completed, what was attempted and did not
  finish, and what is next, with dates. That is the raw material for the weekly report. Each
  member writes their own report prose; nobody writes another member's section.

## Documentation system

Six permanent docs at the root: `CLAUDE.md` (this, ≤16.5 KB), `ROADMAP.md` (current focus,
milestones, handoff), `DECISIONS.md` (append-only why), `ARCHIVE.md` (retired detail), `AGENTS.md`
(one line, routes other tools here), `README.md` (how to run). `TEST-RECORD.md` is the M5
deliverable and stays. Temporary docs carry `⏳ TEMPORARY — DELETE WHEN:` headers: `FORGE.md`
(the design spec) and `BLUEPRINT.md` (the staged plan). `npm run check-links` fails on dead links.
