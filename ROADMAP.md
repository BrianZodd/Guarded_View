# Guarded View — Roadmap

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

**Certificate state (2026-09-06, resolved):** Brian ran `mkcert -install`, `npm run certs` and copied
`rootCA.pem` into `certs/` from his own shell. `openssl verify` passes, Windows trusts
`https://localhost:5173/`, and the API answers over HTTPS on the Wi-Fi address. Remaining: install
`certs/rootCA.pem` on the S23 Ultra and confirm the camera opens from the phone (README, "HTTPS for
the phone").

**Next-session start sequence**
1. Read the workspace `CLAUDE.md` two folders up (loads automatically), then this file, then
   `BLUEPRINT.md`. `CLAUDE.md` here has "Where this repo sits" for orientation.
2. `openssl verify -CAfile certs/rootCA.pem certs/dev.pem` must print OK (the CA in
   `Cert:\CurrentUser\Root` has thumbprint ending `8C3F`); if not, re-run `npm run certs` from
   Brian's own terminal.
3. `git status`, `npm run check`, confirm green before touching anything.

**Next steps, in order**
1. Finish the certificate step above; phone opens `https://<laptop-ip>:5173`, camera works. Screenshot.
2. Brian invites the three teammates (command in `README.md`, "Collaborators").
3. `npm run models` to fetch the BlazeFace model into `packages/web/public/models/`.
4. Stage 2 fakes and the Stage 4 `AssessorDemo` screen, then Stage R measurement on the weakest
   phone, then Stages 3–7 in parallel by owner.

**Open / needs user** — see [Open items](#open-items).

**Gotchas**
- `certs/` is gitignored; every developer runs `npm run certs` on their own machine, **from their own
  terminal**. The Claude desktop app virtualizes `AppData\Local`, so a mkcert CA created from inside a
  Claude session is invisible to the real machine (hit on 2026-09-06: two CAs, dev cert untrusted).
- Model binaries are gitignored; `npm run models` fetches them.
- `exactOptionalPropertyTypes` is on: spread optional config keys conditionally.
- Core uses the `webworker` lib for `crypto` and `TextEncoder` types; never add `dom` to core.

**Git** — branch `main`, tree clean, pushed to `origin` = `https://github.com/BrianZodd/guarded-view`
(private). CI runs on every push and pull request.

## Blueprint state

Blueprint: `BLUEPRINT.md` — stages 0, 1 done; Stage 2 types done, fakes pending; next: Stage R + Stage 2 fakes.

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

1. **NO_EXT_DISPLAY on Android.** `screen.isExtended` is desktop Chrome only. Current behaviour:
   unsupported → UNKNOWN → conceal, and the authoring flow warns "desktop only". Alternative:
   treat unsupported as ADVISORY on mobile. Sponsor's call; raise at the next meeting.
2. **Zero faces.** Current behaviour: no face in frame → UNKNOWN → conceal ("we cannot see you").
   Defensible under FR-21 but will frustrate a recipient who glances away. Tune in Stage R.
3. **VIEW_TOGETHER deferred.** Tell the sponsor it is authored and bound but never satisfied in
   this release because it requires face recognition. Ask whether that is acceptable for M6.
4. **Teammate GitHub usernames** are needed for the invite (README, "Collaborators").
5. The ED2 course `README.md` in Brian's academic folder still says React Native on mobile.
   Brian to update that sentence himself; it is his file.
