<p align="center">
  <img src=".github/readme-banner.webp" alt="Guarded View — Privacy-preserving content sharing with situational-awareness access control." width="100%">
</p>

<p align="center">
  <!-- stack badges, one per line, in the order: languages → frameworks/runtimes → data/infra → tooling -->
  <img alt="TypeScript" src="https://img.shields.io/badge/-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/-React-61DAFB?style=flat-square&logo=react&logoColor=black">
  <img alt="Vite" src="https://img.shields.io/badge/-Vite-646CFF?style=flat-square&logo=vite&logoColor=white">
  <img alt="Node.js" src="https://img.shields.io/badge/-Node.js-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/-SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white">
  <img alt="MediaPipe" src="https://img.shields.io/badge/-MediaPipe-0097A7?style=flat-square">
  <img alt="Vitest" src="https://img.shields.io/badge/-Vitest-6E9F18?style=flat-square&logo=vitest&logoColor=white">
  <img alt="GitHub Actions" src="https://img.shields.io/badge/-GitHub_Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white">
</p>

# Guarded View

Privacy-preserving content sharing with situational-awareness access control. FAU senior design
project P18, Engineering Design 2 (EGN 4952C), Fall 2026, Group 14 (Group 4 in Engineering Design 1).
Sponsored by Dr. Hari Kalva, FAU EECS. Implements U.S. Patent 11,055,437 B2.

The sender attaches viewing restrictions to a photo and encrypts it on their own device (photos only
for now; text cannot be composed or shown).
The recipient's device checks its own surroundings with its own camera and only decrypts while every
restriction is satisfied, re-checking every two seconds for as long as the content is on screen. If a
restriction is not met, the recipient can ask the sender to unlock it and the sender decides.

**Team:** Brian Gomez (lead, policy and access decision engine, integration), Fergie Bermudez
Goumachvili (situational assessment), Amaurys Rodriguez (client application and interface),
Christopher Naraysingh (content protection and key management).

## Index
- [Requirements](#requirements)
- [First-time setup](#first-time-setup)
- [HTTPS for the phone](#https-for-the-phone)
- [Running it](#running-it)
- [Signing in and the demo modes](#signing-in-and-the-demo-modes)
- [Layout](#layout)
- [Collaborators and branches](#collaborators-and-branches)
- [Where to read next](#where-to-read-next)
- [Notification and gate integration](#notification-and-gate-integration)

## Requirements

- Node **24** or newer (the server runs TypeScript directly and uses the built-in SQLite driver).
- npm 11 (comes with Node 24).
- [mkcert](https://github.com/FiloSottile/mkcert) for the development HTTPS certificate.
  Windows: `winget install FiloSottile.mkcert`. macOS: `brew install mkcert`.
- Chrome on the laptop and Chrome on an Android phone on the same Wi-Fi.

## First-time setup

```bash
npm install
npm run certs
npm run models
npm run check
```

`npm run certs` writes `certs/dev.pem` and `certs/dev-key.pem` for `localhost` and every LAN address
of this machine. `npm run models` copies the MediaPipe WASM runtime out of `node_modules` and downloads
the BlazeFace short-range face detector into `packages/web/public/models/`, so the running app never
needs the internet. `npm run check` runs typecheck, tests and the production build.

## HTTPS for the phone

Camera, geolocation and the screen APIs only work in a secure context. `http://<laptop-ip>:5173` from
the phone is not one, so the camera would be dead. The dev server therefore serves HTTPS with a
certificate from your own local mkcert authority, and each device has to trust that authority once.

1. **Laptop:** run `mkcert -install` once, then `npm run certs`, **both from your own terminal**, not
   from a tool that sandboxes `AppData` (the Claude desktop app does; a certificate made inside it is
   signed by an authority your machine never sees). `mkcert -install` adds the local CA to the Windows
   (or macOS) trust store and to Chrome; it touches the system trust store, so it is deliberately manual.
2. **Phone:** copy `rootCA.pem` from the folder `mkcert -CAROOT` prints (on Windows,
   `%LOCALAPPDATA%\mkcert\rootCA.pem`) to the phone, then install it as a CA certificate. Samsung One UI:
   Settings → Security and privacy → More security settings → Install from device storage → CA
   certificate. Stock Android: Settings → Security → Encryption & credentials → Install a certificate →
   CA certificate. Android warns that a third party can monitor traffic; that third party is you.
   Only the public `rootCA.pem` leaves the laptop; `rootCA-key.pem` never does.
3. Open `https://<laptop-wifi-ip>:5173` in Chrome on the phone. The setup-check page shows
   "Secure context: yes" and the camera button works.

Fallbacks, both worse: Chrome's `chrome://flags/#unsafely-treat-insecure-origin-as-secure` on the phone
(camera works, nothing installs), or a tunnel such as cloudflared (real HTTPS, depends on venue Wi-Fi).
Do not build the showcase demo on either.

## Running it

```bash
npm run dev
```

Starts the API server on `http://127.0.0.1:8787` and Vite on `https://0.0.0.0:5173`. Vite proxies
`/api` and `/ws` to the server, so the phone talks to one origin. Open `https://localhost:5173` on the
laptop or `https://<laptop-wifi-ip>:5173` on the phone.

Other commands:

| Command | What |
|---|---|
| `npm run typecheck` | TypeScript across all three packages |
| `npm test` | Vitest in `core` and `web`, `node:test` in `server` and `scripts` |
| `npm run build` | production build of the web client into `packages/web/dist` |
| `npm run check` | all three |
| `npm run check-links` | dead-link check over the permanent docs |
| `npm run demo` | build the web app and serve it with the API over HTTPS on the LAN (`DEMO.md`) |
| `npm run test:scripts` | demo server, device-flow and measurement scorer regression tests |
| `npm run measure:score -- /path/to/run.json` | recompute an exported measurement run; no device verification or sign-off |
| `npm run measure:size` | NFR-17 line counts by package, with the rule printed |

The server's TLS test runs only where a dev certificate exists, and needs the mkcert root CA to trust it:
it looks for `GV_TEST_CA`, then `certs/rootCA.pem`, then the folder `mkcert -CAROOT` prints. `npm run certs`
does not write `certs/rootCA.pem`. CI has no certificate and skips that one test.

## Signing in and the demo modes

The app talks to the real server by default. Sign-in is by device keys made and kept in the browser: type an
account name and press **Create account** on first use; later visits sign in on their own. The keys
live in that browser origin's own storage, so one browser profile holds one account per origin and two
accounts need two devices, two browser profiles or two origins (the 2026-11-14 live check used two origins on
one laptop). Browser storage is not a hardware keystore, and clearing site data loses the account's keys.

| Address | What |
|---|---|
| `/` | the app, against the real server |
| `/?demo=fake` | the app on an in-memory server with stand-in keys, under a banner saying so |
| `/?demo=measure` | the on-device measurement screen (NFR-01, NFR-07, NFR-08, NFR-10) |
| `/?setup` | the secure-context and camera check |
| `/?demo=ss2`, `/?demo=ss3`, `/?demo=e2e` | the single-subsystem demos |

The server keeps its database at `packages/server/data/guarded-view.sqlite`; set `GV_DB` to another file path
for a scratch database. `DEMO.md` is the two-device script.

## Layout

```
packages/core/     platform-free TypeScript: restriction model, canonical serialization, the
                   contracts between subsystems, crypto helpers, evaluation engine, state machine
packages/web/      the client: React + Vite. Runs in Chrome on Android and on the desktop.
packages/server/   the delivery service: Node http + ws + node:sqlite. Stores and routes, never decides.
scripts/           dev.mjs, dev-certs.mjs, fetch-models.mjs, demo.mjs, demo-static.mjs, measure-size.mjs,
                   christopher/ (measurement scorer and threshold tuner)
.github/workflows  CI on every push and pull request
```

## Collaborators and branches

The repository is private (`BrianZodd/Guarded_View`). All four team members are collaborators already.

Work happens on branches named `<owner>/<wbs>-<slug>` (for example `fergie/1.2.2-face-detector`).
Open a pull request; once CI is green, merge it to `main` yourself, with no review wait. Commit
messages name the requirement they serve, for example `core: canonical restriction form (FR-09)`.

## Where to read next

- `CLAUDE.md` — project memory, the invariants, the patented method, restriction status.
- `FORGE.md` — the design spec: what we are building and what was decided against.
- `BLUEPRINT.md` — the staged build plan with code, per subsystem owner.
- `TEST-RECORD.md` — the M5 record: every requirement with its verification and result.
- `ROADMAP.md` — where the build stands right now.
- `DEMO.md` — the two-device live demonstration script.

## Notification and gate integration

The server's key, event and permit routes are `POST /api/packages/:id/key`, `/events` and `/permit`; the
route table is `packages/server/src/routes.ts` and the permit rules are in `DECISIONS.md` (2026-11-14). A
permit request carries the situation summary and, only under `RECORD_SA` with the recipient's consent, one
small frame; the other events carry control fields only. The server relays the summary and the frame to the
sender's live socket and stores neither; its audit row is control fields only.

SS3 calls the real SS1 gate with `release(originalPackage, currentDecision)`, mounted one viewer session per
package. Never persist content keys or plaintext. Conceal clears owned bytes and revokes URLs; disarm drops
the key reference. Browser-managed memory cannot be guaranteed erased.

## WBS 15.2 — false-accept and false-reject tuning

The measurement screen (`?demo=measure`) records detector scores and labelled situations. The local
CLI compares thresholds using the same decision engine as the viewer, then checks a separate run's
observed decisions at the selected thresholds. No images are needed or exported by this workflow.

1. Set the build commit, device model and calibration phase on the measurement screen. Record the
   collection conditions (lighting, distance, glasses, device orientation and participants) separately.
   Gather at least 100 labelled ticks each for one legitimate viewer and two people. If measuring
   NO_EXT_RECORDING, also collect at least 100 phone-pointed ticks. Use Settling during transitions.
   These are collection minimums, not an SRS sample-size requirement or statistical confidence claim.
2. Download JSON as `calibration.json`, then run:

   ```bash
   npm run --silent measure:tune -- calibrate calibration.json > tuning-report.json
   ```

3. Read `recommendation` and the per-candidate, per-situation rates. `null` means no candidate met the
   sample and observed-rate criteria; inspect the failures and collect better coverage instead of
   declaring a successful tune. Selection minimizes false accepts first, false rejects second, then
   distance from the existing 0.5 defaults. The sweep is 0.30–0.95 in 0.05 steps. Raising a face threshold
   can hide a weak second face and increase false accepts, so a higher threshold is not inherently safer.
4. Clear results in the measurement screen, set **validation**, and enter the recommended face and
   object thresholds. Keep the same build, device, browser and restriction configuration. Collect new
   observations under a preplanned held-out protocol with the same population minimums. Download as
   `validation.json`. Do not relabel calibration data as validation or tune using validation outcomes.
5. Check the frozen candidate against the observed validation decisions:

   ```bash
   npm run --silent measure:tune -- validate tuning-report.json validation.json > validation-report.json
   ```

   `observed-targets-met` means the supplied observations meet the rate and sample criteria. Otherwise
   the result is `insufficient-or-failing-validation`. Invalid input exits nonzero. A valid report with
   a failing result still exits zero so it can be saved as evidence; inspect `status`, not only the exit code.
6. Keep both input exports, both reports and the collection conditions with the requirement evidence.
   The tool does not modify viewer defaults. After reviewing held-out results, a separate code change
   can apply the selected constants in `packages/web/src/ss3/useViewerSession.ts` and rerun checks.

NFR-07 counts unauthorized-viewer cases only; NFR-08 counts legitimate refusals including UNKNOWN
and assessment failures. Other refusal situations are reported separately and must also stay at or below
1% false accepts for this tool to recommend a candidate. This extra guard is a tuning rule, not new SRS text.
Replay uses rounded exported scores and cannot recover detections filtered below 0.3 or beyond the
object detector's ten-result cap. Consecutive ticks are correlated. Replay is an estimate; validation uses
actual recorded decisions, and neither step proves general accuracy outside the collection conditions.
