# Guarded View — live demonstration script (M4, M6)

Two devices on one Wi-Fi network: a laptop (the sender) and an Android phone (the recipient), plus a third
account that only has to exist. The scenes follow claim 1 of U.S. Patent 11,055,437 B2 and the two loops in
`CLAUDE.md` ("The patented method"): Fig. 4 steps 424–428 (re-check while displayed) and Fig. 7B/7C
(refuse, notify, request, sender decides). The staged plan this comes from is `BLUEPRINT.md`, Stage 10.

This script says what to do and what the screen should show. It does not script what anyone says.

**Status of this script.** It has not been run on a phone or on two physical devices. What has been run, on
2026-11-14 on one laptop in two browser origins against the real server with a scratch database: register
two accounts, compose and send a photo under `NUM_VIEWERS`, the recipient stays concealed with the camera
denied, the permit request reaches the sender automatically, the sender removes the restriction and the
photo decrypts and shows, the sender withdraws and it conceals at once, the activity view lists each step,
sign-in survives a reload, and a second package arrives in the open inbox without navigation. That covers
scenes 1, 5b, 6 and 7, and the permit request of scene 4 with the camera denied in place of a second face.
Scenes 2 and 3 (a real face, a second person) were not run, nor was a phone, `npm run demo` over TLS on the
LAN, or the Window Management prompt.

## Index
- [One-time setup](#one-time-setup)
- [Starting the demo](#starting-the-demo)
- [Register the accounts](#register-the-accounts)
- [The scenes](#the-scenes)
- [One scene per restriction type](#one-scene-per-restriction-type)
- [When something goes wrong](#when-something-goes-wrong)
- [Known limits](#known-limits)

## One-time setup

Do these from your own terminal, not from a tool that sandboxes `AppData` (README, "HTTPS for the phone").

1. `npm install`
2. `mkcert -install`, then `npm run certs`. This writes `certs/dev.pem` and `certs/dev-key.pem`, naming
   `localhost` and every LAN address the laptop had when it was made, so run `npm run certs` again if the
   laptop's address changes.
3. `npm run models` downloads the face and phone detectors so nothing needs the internet during the demo.
4. Put the mkcert root CA on the phone and install it as a CA certificate. The file is `rootCA.pem` in the
   folder `mkcert -CAROOT` prints. `npm run certs` does not write a `certs/rootCA.pem`, and nothing in this
   repository does; a copy there exists only where someone placed it by hand. The install steps are in the
   README, "HTTPS for the phone".

## Starting the demo

```bash
npm run demo
```

This builds the web app, then serves it and the API from one HTTPS origin on port 8443 (change it with the
`PORT` environment variable), with no Vite. It prints the addresses to open. The laptop uses
`https://localhost:8443/`; the phone uses the laptop's Wi-Fi address it printed, `https://<that address>:8443/`.
Use `npm run demo -- --skip-build` to reuse the last build.

The database is `packages/server/data/guarded-view.sqlite`, the same file `npm run dev` uses, unless the
`GV_DB` environment variable names another file. Accounts made there still exist, and a name that is taken
cannot be created again from a new browser, so set `GV_DB` to a new file path for a clean run (the live check
above used a scratch database).

On the phone, open `https://<laptop address>:8443/?setup` first. "Secure context: yes" means the certificate
is trusted and the camera can work.

**Phone on a USB cable instead (online or remote demos).** `npm run demo -- --usb` serves plain HTTP on
`127.0.0.1:8080` only, with no certificate and no shared Wi-Fi. Run `adb reverse tcp:8080 tcp:8080` with the
phone plugged in, then open `http://127.0.0.1:8080/` on the phone; Chrome treats a loopback address as a
secure context, so the camera works. Each address (`localhost`, `127.0.0.1`, `laptop.localhost`) is its own
browser origin with its own account keys, which lets the laptop and the phone each start from a clean one.
`scrcpy` mirrors the phone into a window that can be screen-shared.

## Register the accounts

Sign-in is by device keys, made and kept in the browser's storage for that origin. One browser profile holds
one account per origin, so each account lives on its own device, browser profile or origin.

1. Laptop: open the app, type an account name, press **Create account**. This is the **sender account**.
2. Phone: open the app, type a different account name, press **Create account**. This is the **phone
   account**, the recipient in the scenes below.
3. Third account, for the `ALLOW_PEOPLE` scene only: on the laptop, in a second browser profile, create a
   third account. Nobody signs in as it during the scenes; it has to exist so the sender can name it.
4. Later visits on the same browser sign in automatically; **Sign out** keeps the keys in that browser.

The sender's account never appears in the recipient or people lists (a sender cannot send to or name
themselves), which is why the `ALLOW_PEOPLE` scene needs the third account.

## The scenes

Roles: the **sender account** works at the laptop, the **phone account** holds the phone. The person at the
phone sits alone in front of it for scene 2.

| # | Scene | Do this | The screen should show | Patent |
|---|---|---|---|---|
| 1 | Protected send | Laptop (sender account): **New**. Content: **Choose a photo** and give a title. Recipients: tick the phone account. Restrictions: leave **Basic** picked (one viewer, only the recipients). The review step shows "Rules the recipient will see and their phone will enforce". **Send**. | The inbox confirms "Sent ... to ...". The picture was sealed on the laptop before it left. | Claim 1 step 1: the package and its restrictions reach the destination |
| 2 | Opens for one viewer | Phone (phone account): Inbox, **Open** the package, read the consent text, press **Start camera**, and answer the browser's camera prompt. | "Checking your surroundings" shows while the camera is in use, then the photo appears. | Steps 2, 3, 5(i); Fig. 4 step 420 |
| 3 | A second person appears | A second person steps into the phone's camera view. | On the next check (every 2 s) the photo is gone and the screen says "Someone else can see the screen." | Fig. 4 steps 424–428; FR-23 |
| 4 | Automatic permit request | Do nothing on the phone. | The phone adds "We asked the sender to unlock this." The laptop shows a notice "Someone is asking you to unlock something." with a **Review** button. | Fig. 7B 724, 726, 728; step 4 |
| 5a | Sender decides: keep locked | Laptop: **Review**. The request lists what was not satisfied. Press **Keep it locked**. | The phone stays concealed and does not ask again for the same refusal. | Fig. 7B 734 |
| 5b | Sender decides: remove | With a fresh package (scenes 1 to 4 again), on the laptop tick the restriction and press **Remove selected** (or **Remove all restrictions**). | The phone shows the photo with both people present. | Step 5(ii); Fig. 7B 736 |
| 5c | Sender decides: replace | Same, but press **Edit restrictions**, set a new rule, and press **Send these restrictions**. | The phone evaluates the new set; it shows the photo only if the new set is met. | Fig. 7C 750 |
| 6 | Withdraw | Laptop: Inbox, **Withdraw** on the sent item, then **Yes, withdraw**. | The phone says "The sender withdrew this." and shows nothing. The item is marked Withdrawn. | FR-24 |
| 7 | Activity log | Laptop: **Activity**. | One row per recorded event with who, when and the outcome: "Shown", "Concealed" with the unmet restrictions, "Asked the sender to unlock", "Sender answered", "Withdrawn". No pictures and no sensor data. | FR-17 |

Scenes 5b and 5c each start from a fresh package (scenes 1 to 4 again), because a removal or replacement
changes what that package allows for that viewer. Later answers build on earlier ones for the same
recipient: a removal does not bring back what the sender had already relaxed or tightened.

## One scene per restriction type

Each scene is a new package from the sender account to the phone account unless the row says otherwise, with
that one restriction switched on (the review step lists it). The sender's switch label is in bold, exactly
as the compose screen words it.

| Type | Sender switch | Make it fail | Recipient sees |
|---|---|---|---|
| `NUM_VIEWERS` | **Limit how many people can look at once** (1) | A second face in the phone's view | "Someone else can see the screen." |
| `MAX_VIEWERS` | **Limit how many people can see it, across every time it is opened** (**people in total for each recipient, across every opening**) | Different people take turns until the total passes the limit | "As many people as the sender allowed have already seen this." |
| `ALLOW_PEOPLE` | **Only these people may open it**: untick the phone account (it starts ticked) and tick the third account, and send to the phone account | The phone account is a recipient but not on the list. The review step warns that it will never be able to open it; send anyway | "This was not sent to you." |
| `DENY_PEOPLE` | **Keep it from these people**: tick the phone account | The phone account opens it. The review step warns the same way | "The sender asked that you not see this." |
| `ALLOWED_LOCATION` | **Only open it near a place** (**Use my location**, then **metres around that spot**) | Open it outside the radius | "You are not in the place the sender allowed." |
| `NO_EXT_RECORDING` | **No other phone in view** | Hold another phone in the camera's view | "Another phone can be seen near the screen. Put it away to view this." |
| `NO_EXT_DISPLAY` | **No second screen or projector**. The recipient is the laptop, not the phone: send to the laptop's account from the phone account, or from the third account in its second browser profile | On the laptop, press **Start camera** (the browser may ask for permission to see the screens) with a second monitor extended | "Disconnect the second screen to view this." Opened on the phone it stays concealed, see the limits |
| `RECORD_SA` | **Send me a picture if it stays locked for them**, together with another restriction that will fail, such as `NUM_VIEWERS` | The recipient answers the consent question, then a refusal happens | **Yes**: the unlock request on the laptop carries what their device saw ("2 faces were in view of their camera.") and one small picture with the note "The picture is kept only while this request is open." **No**: the phone says "You declined to let the sender see your surroundings." and stays concealed, and the request carries the summary and no picture |

Identity restrictions work by account name plus a face count, not by recognising a face (`CLAUDE.md`,
"Restriction status"). `NO_EXT_DISPLAY` on the laptop needs a built-in screen with nothing extended; a
desktop PC with only an external monitor cannot confirm it.

## When something goes wrong

- **Camera denied.** The viewer screen stays concealed and says the camera permission is needed. Allow the
  camera for the page in Chrome's site settings and reload. Fail-closed is the correct behaviour; show it
  if it happens.
- **Certificate warning on the phone, or "Secure context: NO".** The phone does not trust the mkcert root CA
  yet, or the address is not one the certificate covers. Install the CA (README, "HTTPS for the phone") or
  run `npm run certs` again and restart the demo. The README lists two fallbacks (a Chrome flag, a tunnel)
  and says not to build the showcase on either.
- **The phone cannot reach the laptop at all.** Some venue networks stop devices talking to each other. The
  blueprint's fallback is the laptop's own hotspot with the phone joined to it; the repository does not record
  a hotspot name, and the certificate must cover the address the hotspot gives the laptop, so run
  `npm run certs` after the hotspot is up and then start the demo. This has not been rehearsed.
- **No live updates.** The status line under the top bar says "Reconnecting…". Content that is already open
  stays under the same on-device checks, and the screen says a withdrawal or an answer from the sender only
  takes effect once the connection is back. Wait for "Live updates on".
- **Concealed and no reason.** Face the camera, keep it uncovered, and wait one check (2 s). No face in view
  conceals ("We cannot see you").
- **A name is already taken.** A database that has been used before keeps its accounts; use a new `GV_DB`
  file for a clean run.

## Known limits

Say these plainly; `CLAUDE.md` ("Restriction status") and `ROADMAP.md` ("Open items") are the source.

- `VIEW_TOGETHER` is deferred. It needs face recognition, so it is hidden when composing and a set that
  contains it never opens.
- `NO_EXT_DISPLAY` cannot be answered on Android Chrome (no screen API), so on the phone it conceals and the
  sender can remove it. Mirroring and casting cannot be seen from a web page on any platform. It works on a
  desktop with one built-in screen and the Window Management permission granted at the consent step; that
  prompt has not been seen yet.
- `NO_EXT_RECORDING` sees a phone only when the camera can see it, and only as the detector's `cell phone`
  label above its score threshold. The detector's accuracy has not been measured.
- `ALLOW_PEOPLE` and `DENY_PEOPLE` check the signed-in account plus exactly one face; faces are counted,
  not recognised.
- A permit request carries a summary of what the recipient's device saw: how many faces, the location result
  and whether more than one screen is connected. It carries one small picture only when the package has
  `RECORD_SA` and the recipient agreed at open time. The server passes both to the sender's live connection and
  keeps neither; its record of the request is control information only. A request that arrives while the
  sender is offline is rebuilt later without the summary or the picture, and the sender prompt says so.
- A withdrawal, or an answer from the sender, takes effect on a device when its connection to the server
  returns. Until then what is open stays under the on-device checks.
- Photos only. Compose offers photos only; any other kind of package would stay concealed ("This kind of
  content cannot be shown in this app yet. Only photos can.").
- Device keys live in the browser's own storage; a browser is not a hardware keystore (FR-07), clearing site
  data loses the account, and browser memory cannot be guaranteed erased after a conceal.
- A permit response is not signed by the sender, so a compromised server could forge one: the server is
  trusted not to decide, and it is not cryptographically prevented from it.
- Registration is open and not rate-limited, and one account can fill another's 64 live inbox slots.
- One account per browser profile and origin, one device per account, no offline operation of the server link.
- An empty frame conceals, so a viewer who looks away is refused until the camera sees them again.
- A check that stalls conceals after 3 s and the next check tries again; the bound against the SRS wording is
  an open decision (`ROADMAP.md`).

Measured numbers (timing, false accepts and rejects) are in `TEST-RECORD.md`, recorded with the measurement
screen at `?demo=measure`; none exists yet, and this script makes no claim about them. `npm run measure:size`
prints the NFR-17 line count: at the last run it reported the web package at about 64% of all lines against
the 20% target.

## WBS 13.2 evidence worksheet

Copy this worksheet for each real run; leave unperformed steps **NOT RUN**. Automated rehearsals do
not complete this worksheet. Use the real server at `/`, not `?demo=fake` or a subsystem demo.
Use only `NUM_VIEWERS = 1` for this minimal scenario so unrelated restrictions do not confound it.
The broader scenes above remain the full demonstration script.

- Date/time and operator: _not recorded_
- Build commit and local patch identifier (if any): _not recorded_
- Sender device, OS, browser/version, origin: _not recorded_
- Recipient device, OS, browser/version, origin: _not recorded_
- Confirm two distinct physical devices and trusted HTTPS: _not verified_
- Camera/model configuration, lighting, distance, network: _not recorded_
- Scratch database and test account labels (no credentials): _not recorded_

| Step | Action and expected observation | Actual result | Evidence file/time | Status |
|---|---|---|---|---|
| 1 | Send a test photo to exactly one authenticated recipient; recipient inbox receives it | | | NOT RUN |
| 2 | Deny camera permission: no photo appears; plain-language refusal | | | NOT RUN |
| 3 | Reopen, grant camera permission, one viewer: photo appears | | | NOT RUN |
| 4 | Second person enters: photo conceals on reassessment; sender receives permit request | | | NOT RUN |
| 5 | Sender denies request while two people remain: photo stays concealed | | | NOT RUN |
| 6 | Second person leaves: photo resumes under the original restriction | | | NOT RUN |
| 7 | Cover camera, then uncover: photo conceals, then resumes; record actual sensor status/reason | | | NOT RUN |
| 8 | Second person enters again; sender removes NUM_VIEWERS: photo resumes after re-evaluation | | | NOT RUN |
| 9 | Sender revokes while photo is visible: photo conceals; reopen is refused | | | NOT RUN |
| 10 | Inspect sender activity for refusal, request, answer and revocation | | | NOT RUN |

Record failures and deviations, not just successful screenshots. Record conceal/restore times only from
actual timed observations with the measurement method and uncertainty. Do not call concealment
instantaneous: checks run every two seconds and asynchronous work adds time. The measurement screen
stops restoration timing at the state machine, before key release/render; time the actual photo separately.
Do not put private photos, keys, tokens, database contents or unconsented camera frames in evidence.
