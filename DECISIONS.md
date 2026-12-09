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

## 2026-09-20 — SS3 gets a port onto SS1's key gate rather than waiting for it

Stage 5's hook needs `armGate`, `release`, `conceal` and `disarmGate`. Those live in
`web/src/ss1/keyGate.ts`, which is Christopher's file and is not written; PR #1 merged content
encryption only. Brian's call was to build the hook anyway and write down how. Four options were on
the table. Writing `ss1/keyGate.ts` myself puts my code in his path and makes Stage 3 look half
done, so it was out. Stubbing that same path and deleting it later has the same problem plus a stub
that gets merged and forgotten. Passing the gate into `useViewerSession` as a ninth parameter works
but changes the hook's signature away from the blueprint and misrepresents the gate's lifetime: the
real one is a module singleton because the key and the decrypted buffer are.

What shipped is `web/src/ss3/keyGate.ts`, a port in my folder. It declares a `KeyGate` interface
holding the blueprint's Stage 3 signatures verbatim, re-exports the four functions so the hook's
call sites are the sketch unchanged, and carries a default that refuses to release. Three things
this had to hold to and does. The real gate stays Christopher's: nothing was written into `ss1/`
and Stage 3 is still open. The hook needs no rewrite when the gate lands: one line in my file
becomes `import * as ss1 from '../ss1/keyGate.ts'`, and because `KeyGate` is his contract expressed
as a type, the compiler checks his signatures against the blueprint instead of a reviewer doing it
by eye. And the ordering contract is provable, in fact more provable than against the real gate: the
test installs a gate that records every call and can hold a release open, so "leaving VISIBLE
conceals and drops the object URL before the state change is observable" is asserted by reading the
committed DOM from inside `conceal()` — it still says VISIBLE when the key is dropped.

The honest cost, recorded in `TEST-RECORD.md` rather than glossed: FR-16 and NFR-11 are **partial**,
not pass. The hook calls the gate at the right moment; whether the gate actually zeroes the buffer
and revokes the URL is Stage 3's test and is not written. The default also means the app today
cannot display anything at all, which is the truth and matches invariant 2.

## 2026-09-20 — Small things Stage 5 left open

`recordDecision` takes the sender function as a second parameter instead of importing a client, so
`audit.ts` has no transport of its own and the tests need no network fake. It tracks displayed or
not displayed per package rather than the full viewer state, because only two events ever leave the
device; that also stops `CONCEALED → AWAITING → CONCEALED` posting a spurious pair. A post is
recorded optimistically and rolled back if the send rejects, the same shape the hook already uses
for `reportViewers`, so a slow POST cannot double-send and a failed one is retried on the next
change. After the sender denies, the same refusal is not sent again: `lastSent` is kept through
`PERMIT_DENIED` (patent 744–746), so the viewer does not pester someone who just said no.

`packages/web` had no test runner. It now has Vitest with jsdom, matching core, so the hook can be
driven through a real React render with fake timers; CI picks it up with no workflow change.

One wart left alone rather than fixed quietly. The blueprint hands `performance.now()` to `evaluate`
as `now`, so `AccessDecision.at` is a monotonic timestamp while `AuditRecord.at` and every
`SourceEvent.at` are epoch milliseconds. It is correct for `latencyMs` and wrong as a wall-clock
time. Nothing reads `decision.at` yet; Stage 6 or Stage 7 should settle it before the audit row
depends on it.

## 2026-10-04 — The secure renderer is an SS3 component that SS4's viewer mounts

The blueprint has no stage for the renderer; "renders only when `state === 'VISIBLE'`" is one line
inside Stage 6's `Viewer.tsx` bullet, which is Amaurys's. That rule is the last step of the ordering
contract, so it now lives next to the hook in `web/src/ss3/SecureRenderer.tsx` and `Viewer.tsx`
mounts it instead of writing the condition itself. The overlay is the default and the `<img>` only
exists while the state is VISIBLE with an object URL, so concealing removes it in the same render.
The renderer never stores or revokes the URL; the hook and the gate own both.

Images only. Showing `text/*` from an object URL without the text passing through React state means
a sandboxed iframe, where none of the hardening below can reach and selection cannot be stopped.
That is an open item for Brian, not a quiet choice.

The hardening is cheap on purpose: no drag, no context menu, no selection, no touch callout. A web
page cannot stop a screenshot, a screen recording or a second camera pointed at the screen, and the
renderer does not claim to. `NO_EXT_RECORDING` covers the second camera in view; the rest is out of
reach of any web app and is said so to the sponsor rather than implied.

Page hidden or window blurred: the machine has no event for it and none was added. The renderer
removes the image at once and sends a disallowing `DECISION`, the existing way out of VISIBLE, so
the hook conceals and the gate drops the plaintext. The gap: the next tick can allow again while
the tab is still hidden, decrypting into memory while the renderer keeps the image off screen.
Closing it properly means the hook skipping `release` while the page is hidden; open item.

## 2026-10-04 — WBS 13.1 starts as a single-device slice

The M4 round trip in BLUEPRINT Stage 8 needs a second device, SS1's gate and the server's key
broker. As of today Stage 3's gate and key wrapping are not on `main`, and Stage 6's viewer is not
either; Amaurys has gateway, store and compose branches pushed but unmerged. Waiting would leave
nothing to show at the Modules 3 and 4 demo, so 13.1 starts with what exists: `?demo=e2e` runs the
real camera and BlazeFace (SS2), the real engine, machine, tick loop and renderer (SS3), and real
AES-256-GCM with the restriction set as AAD. The device encrypts a bundled sample on load, keeps only
the ciphertext, and decrypts only when the hook asks after an allowing decision.

The one stand-in is `web/src/ss3/localKeyGate.ts`, which plays SS1's gate and the broker on one
device. It is demo-only, labelled on screen, never the default (`keyGate.ts` still refuses), and
marked `nova:` to be retired when Stages 3 and 7 land. It does not count toward M4; M4 is still the
two-device round trip.

Found on the way and left with its owner: on Brian's laptop Chrome's default camera is a virtual
"Camera Share" device that cannot start, and `ss2/camera.ts` asks only for `facingMode: 'user'`, so
the assessor reports `absent` and the content stays concealed. That is the correct fail-closed
result, but the real webcam was right there. Fergie's fix: on `NotReadableError`, retry each
`videoinput` by `deviceId` before giving up. Worked around for the demo by choosing the real sensor in
Chrome's camera setting.

## 2026-10-04 — Christopher Task 7 and Task 8 branch

- Based on Amaurys's backend-stores revision `9d70d3b`, which already includes his gateway.
  The new branch adds handlers through the existing route table; it does not replace his server.
- Christopher explicitly requested control-only notifications. REFUSED and PERMIT_REQUEST now
  carry kind, timestamp, authenticated viewer id and unmet restriction types only. Sensor summaries,
  frames, content and keys are rejected by the server, not merely omitted by the client.
  **For Brian's review:** this intentionally differs from the earlier patent-728 summary/frame plan
  in BLUEPRINT.md and CLAUDE.md. Do not claim that the original SA-sharing requirement is complete;
  the control-only requirement supplied for this task takes precedence for this branch.
- Sender responses use the existing REMOVE / REPLACE / DENY vocabulary. REMOVE all restrictions
  grants a permit; REMOVE selected types relaxes those types; REPLACE updates the effective set.
  The request includes viewerId to prevent broadcasting a recipient-specific response to everybody.
  Original encrypted restrictions remain unchanged for AES-GCM AAD. Revoke remains Amaurys's route.
- Notifications and responses are audited and pushed only to the authorized account. A 202 response
  includes the count of live sockets reached. This is live delivery, not a durable offline inbox:
  reconnect replay, acknowledgements, deduplication and sender UI are follow-up integration work.
- The real SS1 gate replaces the refusing default behind Brian's port. Its release contract now
  requires the current AccessDecision. Denied/UNKNOWN decisions cannot invoke decryption; async
  decryption is invalidated by conceal/disarm/re-arm. SS3 also checks liveness after fetch and unwrap.
- The gate accepts non-extractable AES-256-GCM keys only. RSA-OAEP SHA-256 unwrap is provided for
  the existing injected unwrap callback. Device identity persistence and sender wrapping remain
  separate Stage 3 work. The server broker returns only the caller's wrapped key, never plaintext.
- Conceal overwrites the owned plaintext array and revokes its Blob URL; disarm also drops the key
  reference. JavaScript cannot guarantee zeroization of browser-managed CryptoKey or Blob memory.
  FR-07 platform-keystore completion and guaranteed zeroization are not claimed.

## 2026-11-14 — The sender's answers compose into one permit in force

A sender can answer one permit request more than once, and until now each answer replaced the last: a
REMOVE was applied to the original set instead of to the set the sender had just written, a DENY after
a REPLACE stored the denial and a reopen went back to the original, and REMOVE of one type then another
brought the first back. The device and the server also disagreed, because the device kept the last
answer it heard while the server kept the last answer it stored. A sender who tightened a package and
then relaxed one rule could end up looser than the original, which is the wrong way to fail.

One function in core, `composePermit`, now gives the permit in force from the one before it and the new
answer. A REPLACE is the new set. A REMOVE takes types out of a previous replacement, adds to a previous
removal, and otherwise stands alone. A DENY leaves a previous replacement in force, since a denial must
never loosen what the sender tightened, and otherwise withdraws earlier removals so the original set
applies. The server stores the result when an answer arrives and the device applies the same function to
a pushed answer, so a re-read of the package equals what the live path produced. `effectiveRestrictions`
is unchanged.

Answers are numbered by the server per package and recipient, carried in the push and in the package
view. The device applies an answer only if its number is the next one, ignores an older one, and re-reads
the package when a number is skipped, so a slow read after a reconnect can no longer put an older
permit over a newer push. The state machine events still follow the answer that just arrived: a denial
conceals, anything else is a grant. A denial that arrives while the permit request is still being sent
now leaves the viewer concealed instead of awaiting.

## 2026-11-14 — Permit requests carry the summary and, under RECORD_SA with consent, one frame

The 2026-09-06 decision is now implemented, and it supersedes the control-only variant of 2026-10-04.
The consent screen promised the recipient a picture and the sender prompt promised a summary, but the
request carried control fields only and the server refused anything more, so neither was ever sent.
Pending the project lead's confirmation (the 2026-09-06 decision was itself to be confirmed with the
sponsor).

Every `PERMIT_REQUEST` carries the structured `SaSummary` built from the assessment that produced the
refusal. It also carries one low-resolution JPEG, base64url, only when the effective restriction set
holds RECORD_SA and the recipient consented at open time (CLAUDE.md invariant 4, patent step 728). The
frame goes into that one request and is not kept in state, in a store, in a log or in the audit ring.
`REFUSED`, `DISPLAYED` and `CONCEALED` stay control-only. The server checks the exact keys, the ranges
of the summary and that a frame is a JPEG of at most 32 KiB, which is generous for a 160 px picture at
quality 0.5, and accepts a frame only when the recipient's effective set, the package's stored set with
the sender's stored permit applied, contains RECORD_SA. That is a check of the message against stored
data, not an access decision. It routes the event to the sender only and writes the audit row from the
control fields alone, so neither the summary nor the frame is stored.

A request rebuilt from the audit log after the sender was offline therefore has no summary or frame,
and the sender prompt says that plainly. The picture is held in memory in the pending request and goes
when the request is answered, replaced or cleared. A sender's answer that first brings RECORD_SA into
the effective set makes the viewer ask the recipient before anything is shown; until they answer, the
content stays concealed and no request is sent on that account.

## 2026-11-14 — An assessment that never finishes conceals

The tick loop waits for each assessment before it schedules the next, so one that never settled, such as
a location check waiting on a permission prompt left open, left content on screen with nothing to
re-check it. An assessment that has produced nothing 3000 ms after it began, the NFR-02 ceiling, now
conceals; the loop keeps ticking and a result that arrives late is dropped, not evaluated. In the worst
case a stalled assessment leaves content resting on a decision up to TICK_MS plus 3000 ms old, 5 s;
holding it to a strict 3 s would need a 1 s bound and would conceal on a slow phone, since NFR-01 allows a
decision up to 2 s. The location check has its own 6000 ms bound that counts prompt time.

## 2026-11-14 — With the push link down, open content stays under the local checks

NFR-22 says "Conceal when offline and a check cannot be performed locally", and every check runs on the
device, so being offline never skips one. FR-24 says "Sender can revoke access to delivered content" and
sets no time. So content already open stays open under the same checks while the link is down, and a
withdrawal or an answer from the sender takes effect when the connection returns, when the device reads
the package again. The screen now says exactly that; it used to say nothing is shown until the answer
arrives, which was not true. Concealing on every lost link was the other reading and was not taken,
because no requirement asks for it. Separately, a login that runs out while the socket is down now counts
as a lost session, which renews it and conceals the viewer meanwhile.

## 2026-12-06 — Three security levels replace the wall of switches on step 3

Professor feedback from the first demo asked for an interface the general public finds easy. Step 3 now
opens on three cards, Basic, Sensitive and Classified (Brian's call), each a superset of the one below:
Basic is one viewer and only the recipients (the old "Only them, alone"), Sensitive adds `NO_EXT_RECORDING`,
Classified adds `NO_EXT_DISPLAY` and `RECORD_SA`. Basic is picked from the start, so most sends need no
choice on that step. The per-restriction switches, saved sets and earlier sends sit under "Advanced"; any
set that is not exactly a level shows as Custom. `MAX_VIEWERS`, `DENY_PEOPLE` and `ALLOWED_LOCATION` stay
Advanced-only: the first two need per-send values, and a location needs the sender's own fix. Classified
says on its card that a phone cannot confirm it has no second screen, so there it stays concealed until the
sender unlocks it. The "Private, here" preset went with the old chips. Levels are a UI grouping only; the
restriction types and canonical form are unchanged (invariant 7). Code: `web/src/ui/securityLevels.ts`.

## 2026-12-09 — The phone check looks at three frames, counts "remote", and starts at 0.3

Teammates held a phone up to the camera and `NO_EXT_RECORDING` did not conceal. One frame every 2 s misses a
phone in motion or at an angle, and COCO detectors often call a phone held back-first a "remote". Each check
now runs EfficientDet-Lite0 on three consecutive frames and keeps each label's best score; `RECORDING_DEVICE_LABELS`
adds `remote`; the default object threshold drops from 0.5 to 0.3 (Fergie's value from PR #31, after phones were missed on her device) and the detector's own floor to 0.25. All
three only make concealing more likely (NFR-21): a TV remote in view now conceals too. The three-frame check took
about 360 ms on the laptop once loaded; the phone cost and the 0.3 value are unmeasured until a `?demo=measure`
run with a held-up phone. Code: `web/src/ss2/objectDetector.ts`, `core/src/evaluate.ts`.
