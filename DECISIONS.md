# Guarded View — Decisions Log

The append-only ledger of *what changed and why* — project substance (product / schema / architecture /
behavior) whose rationale isn't visible in the code. Methodology / how-we-work changes don't go here; they
self-document in place, and the commit is their timeline.

> **Section-scoped.** To pull one entry, grep its dated header and read that slice — don't load the whole
> file. Entries are chronological.

## Index
- [2026-09-06 — Stack: PWA-style web client, not React Native](#2026-09-06--stack-pwa-style-web-client-not-react-native)
- [2026-09-06 — No service worker](#2026-09-06--no-service-worker)
- [2026-09-06 — Vision library: MediaPipe tasks-vision FaceDetector](#2026-09-06--vision-library-mediapipe-tasks-vision-facedetector)
- [2026-09-06 — Identity by account, not face recognition](#2026-09-06--identity-by-account-not-face-recognition)
- [2026-09-06 — Permit requests carry a summary; a frame only under RECORD_SA](#2026-09-06--permit-requests-carry-a-summary-a-frame-only-under-record_sa)
- [2026-09-06 — Device keypair identity instead of passwords](#2026-09-06--device-keypair-identity-instead-of-passwords)
- [2026-09-06 — Server: Node http + ws + node:sqlite, no framework, no BaaS](#2026-09-06--server-node-http--ws--nodesqlite-no-framework-no-baas)
- [2026-09-06 — Binding: package id and canonical restrictions as AES-GCM AAD](#2026-09-06--binding-package-id-and-canonical-restrictions-as-aes-gcm-aad)
- [2026-09-06 — Three packages, no testkit package](#2026-09-06--three-packages-no-testkit-package)
- [2026-09-13 — A sender REMOVE of every restriction allows display](#2026-09-13--a-sender-remove-of-every-restriction-allows-display)
- [2026-09-13 — Engine fails closed on bad location fixes and missing frames; known facts first](#2026-09-13--engine-fails-closed-on-bad-location-fixes-and-missing-frames-known-facts-first)

---

## 2026-09-06 — Stack: PWA-style web client, not React Native

The July progress report and the ED2 course README recorded "TypeScript across the board and React
Native on mobile". Replaced with one React + Vite web app that runs in Chrome on Android and on the
desktop. Reasons: NFR-16 (one mobile platform and one desktop browser) is satisfied by a single
codebase with no native build, no Expo, no camera bridge, no keystore bridge; four students with one
semester cannot afford two client code paths; every sensor the design needs (camera, geolocation,
screen count) has a web API. Trade-off accepted: an IndexedDB `CryptoKey` is not a hardware-backed
keystore (FR-07 is met by analogue, documented honestly), and "installable" means Add to Home Screen.

## 2026-09-06 — No service worker

The build briefing planned a PWA with a service worker and warned that the default caching strategy
would cache ciphertext and key-broker responses. Nothing in the SRS requires offline operation or
installability, so the service worker is removed rather than audited. A web manifest is kept for Add
to Home Screen. Trade-off: no offline shell. NFR-22 already says offline concealment is the correct
behaviour when a check cannot run, so offline was never a goal.

## 2026-09-06 — Vision library: MediaPipe tasks-vision FaceDetector

Recommended without phone measurements, which Stage R of `BLUEPRINT.md` supplies. Reasons: it is what
the sponsor's project sheet and the proposal's literature review pointed to; BlazeFace short-range is
a 200 KB model designed for front-camera selfie distance; the package runs WASM with a GPU delegate in
Chrome; one npm dependency, no Python, no build. Alternatives weighed: TensorFlow.js needs a separate
model package and a heavier dependency tree for the same BlazeFace weights; OpenCV.js is an 8 MB+ WASM
with Haar cascades that are worse than BlazeFace at this task. The only open question is battery and
latency on the weakest phone, which is a measurement, not a debate.

## 2026-09-06 — Identity by account, not face recognition

`ALLOW_PEOPLE` and `DENY_PEOPLE` compare the authenticated recipient account against the list and
require exactly one face in frame. `VIEW_TOGETHER` is deferred. The patent (col. 5 l. 40) lists email
address and numeric identifier alongside biometrics as ways to identify individuals, so this is inside
the method. Trade-off: the system cannot tell that the one face is the account holder; a stretch stage
with a browser face-embedding model is possible after M4 if time allows. Brian chose this scope on
2026-09-06 for a bare-minimum passing build.

## 2026-09-06 — Permit requests carry a summary; a frame only under RECORD_SA

The patent's own description of step 728–730 sends the sender a picture of the people present. NFR-23
forbids camera data leaving the device. Resolution chosen by Brian on 2026-09-06: every permit request
carries a structured `SaSummary` (face count, top score, location if applicable, display state). A
low-resolution JPEG travels only when the sender set `RECORD_SA` and the recipient consented at open
time. This keeps NFR-23 as the default and gives the sender real information for the 732 decision.
To be confirmed with the sponsor.

## 2026-09-06 — Device keypair identity instead of passwords

Each device generates an ECDSA P-256 signing pair and an RSA-OAEP wrapping pair, non-extractable, in
IndexedDB. Registration uploads the public halves under a chosen account id. Login is a signed server
nonce. Reasons: FR-14 asks for identity verification before key release, and a signed challenge is a
real verification of the registered device; no passwords means nothing for students to store, hash or
leak; the same wrapping key is what makes per-recipient key wrapping (FR-15) work. Trade-off: an
account is bound to one device; adding a second device is out of scope and documented.

## 2026-09-06 — Server: Node http + ws + node:sqlite, no framework, no BaaS

Supabase and Firebase were rejected: the server's whole job is to store ciphertext, release one
wrapped key to one verified recipient, and push messages between two people. That is a few hundred
lines. Node 24 ships SQLite and runs TypeScript directly, so the server has no build step and one
runtime dependency (`ws`). Trade-off: the demo depends on Brian's laptop being on the same Wi-Fi as
the phone. That was already the plan.

## 2026-09-06 — Binding: package id and canonical restrictions as AES-GCM AAD

FR-09 requires that restrictions and content cannot be substituted independently. The additional
authenticated data is `utf8(id + "\n" + canonicalize(restrictions))`. Including the package id stops a
ciphertext being re-homed under another package's restrictions. Restrictions stay in plaintext in the
package because the recipient must read them before deciding whether to decrypt. Trade-off: the
restrictions are visible to the server; they were always going to be, since the patent lets the
server evaluate them (Fig. 6).

## 2026-09-06 — Three packages, no testkit package

The briefing proposed `core`, `web`, `server`, `testkit`. Tests live inside the package they test and
the measurement harness is a screen in the web app, so `testkit` was dropped. Fewer packages, fewer
places for four people to look.

## 2026-09-13 — A sender REMOVE of every restriction allows display

The blueprint's `effectiveRestrictions` fell back to the original set when a `REMOVE` permit dropped
every restriction, so a package could never become unrestricted. That conflicts with the patent, the
spec of record: claim 1 step 5(ii) displays content once the restriction is removed by the source,
and Fig. 7C step 736 displays when the sender allows without a new restriction. It also broke the
main demo, since Stage 6's Unlock sends `remove: event.unmet` and a package with only `NUM_VIEWERS`
would have stayed concealed after the sender said yes. Brian's call: an empty effective set, which
the engine allows. The safety argument is unchanged: the permit only arrives over the sender's
authenticated channel, the AAD and decryption still bind the original set, and every other path
still conceals.

## 2026-09-13 — Engine fails closed on bad location fixes and missing frames; known facts first

Three changes to the blueprint's `evaluate.ts`, approved by Brian before code. A location fix with a
missing, negative or non-finite accuracy radius, or a non-finite coordinate, is `UNKNOWN
LOCATION_UNAVAILABLE`; the blueprint's `accuracyM ?? 0` read it as a perfect fix and could allow at the
fence edge (NFR-21). `RECORD_SA` is satisfied only when a non-empty frame was actually captured, not
just consented to, because `browserAssessor` returns an empty JPEG when `toBlob` fails; otherwise
`UNKNOWN CAMERA_UNAVAILABLE`. Facts known without a sensor are checked before the camera gate: a viewer
missing from `ALLOW_PEOPLE`, listed in `DENY_PEOPLE`, or a session already over `MAX_VIEWERS` gets that
reason instead of `CAMERA_DENIED` or `NO_FACE`. Both conceal, but the recipient (FR-01) and the sender
reading a permit request see the real reason.

## 2026-09-13 — Patent conformance: restrictions (2), (7), (8) and the automatic permit request

Brian asked for the whole project to follow the patent. A full read of claims 1–24, col. 5–8 and
Figs. 4 and 7A–7C found four places where the plan did less than the patent says; Brian took the
recommended option on each. **Restriction (2)** is a running total of people who viewed "at the same
and/or different times" (col. 6 ll. 7–17), not the session's largest simultaneous count, which
undercounted A-then-B and reset on reopen; the total now persists per recipient on the server, which
stores it and never evaluates it. **Restriction (7)** is satisfied only when image analysis finds no
recording device (claim 9); `ADVISORY` display-without-checking is gone, and EfficientDet-Lite0 from
the same MediaPipe package looks for `cell phone`, UNKNOWN when it cannot run. **Restriction (8)** is
satisfied only when external projection is known to be off (claim 10); `screen.isExtended` alone
missed a closed laptop on a projector, so it now needs exactly one built-in screen, and mirroring,
which no web API can see, stays a documented limit. **Claim 1 step 4** makes notifying the source (726)
and requesting removal with the SA information (728) part of the method, so the viewer sends both
automatically once per refusal instead of waiting for a button. Separately, col. 4 ll. 19–22 moves the
content key fetch to after the first allowing decision. This supersedes the SRS 1.2 advisory
treatment of `NO_EXT_RECORDING`; the patent wins under NFR-04.
