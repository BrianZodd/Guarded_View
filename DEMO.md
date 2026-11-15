# Guarded View — live demonstration script (M4, M6)

Two devices on one Wi-Fi network: a laptop (the sender, and later a viewer for the display scene) and an
Android phone (the recipient). The scenes follow claim 1 of U.S. Patent 11,055,437 B2 and the two loops in
`CLAUDE.md` ("The patented method"): Fig. 4 steps 424–428 (re-check while displayed) and Fig. 7B/7C
(refuse, notify, request, sender decides). The staged plan this comes from is `BLUEPRINT.md`, Stage 10.

This script says what to do and what the screen should show. It does not script what anyone says.

## Index
- [One-time setup](#one-time-setup)
- [Starting the demo](#starting-the-demo)
- [Register the two accounts](#register-the-two-accounts)
- [The scenes](#the-scenes)
- [One scene per restriction type](#one-scene-per-restriction-type)
- [When something goes wrong](#when-something-goes-wrong)
- [Known limits](#known-limits)

## One-time setup

Do these from your own terminal, not from a tool that sandboxes `AppData` (README, "HTTPS for the phone").

1. `npm install`
2. `mkcert -install`, then `npm run certs`. The certificate names `localhost` and every LAN address the
   laptop had when it was made, so run `npm run certs` again if the laptop's address changes.
3. `npm run models` downloads the face and phone detectors so nothing needs the internet during the demo.
4. Install `certs/rootCA.pem` on the phone as a CA certificate. The steps are in the README, "HTTPS for the
   phone"; the file to copy is the one in the folder `mkcert -CAROOT` prints.

## Starting the demo

```bash
npm run demo
```

This builds the web app, then serves it and the API from one HTTPS origin on port 8443 (change it with the
`PORT` environment variable), with no Vite. It prints the addresses to open. The laptop uses
`https://localhost:8443/`; the phone uses the laptop's Wi-Fi address it printed, `https://<that address>:8443/`.
Use `npm run demo -- --skip-build` to reuse the last build. It uses the same database file as
`npm run dev`, so accounts made there still exist.

On the phone, open `https://<laptop address>:8443/?setup` first. "Secure context: yes" means the certificate
is trusted and the camera can work.

## Register the two accounts

Sign-in is by device keys, made and kept in the browser. One browser profile holds one account, so the two
accounts live on the two devices.

1. Laptop: open the app, type an account name, press **Create account**.
2. Phone: open the app, type a different account name, press **Create account**.
3. Later visits on the same browser sign in automatically; **Sign out** keeps the keys in that browser.

## The scenes

Roles: the **sender** works at the laptop, the **viewer** holds the phone. The viewer sits alone in front of
the phone for scene 2.

| # | Scene | Do this | The screen should show | Patent |
|---|---|---|---|---|
| 1 | Protected send | Laptop: **New**. Content step: **Photo**, choose a picture and a title. Recipients: tick the phone's account. Restrictions: press the **Only them, alone** preset. Review reads "Rules the recipient will see and their phone will enforce". **Send**. | The inbox confirms "Sent ... to ...". The picture was sealed on the laptop before it left. | Claim 1 step 1: the package and its restrictions reach the destination |
| 2 | Opens for one viewer | Phone: Inbox, **Open** the package, answer the consent prompts and the browser's camera prompt. | "Checking your surroundings" shows while the camera is in use, then the photo appears. | Steps 2, 3, 5(i); Fig. 4 step 420 |
| 3 | A second person appears | A second person steps into the phone's camera view. | On the next check (every 2 s) the photo is gone and the screen says "Someone else can see the screen." | Fig. 4 steps 424–428; FR-23 |
| 4 | Automatic permit request | Do nothing on the phone. | The phone adds "We asked the sender to unlock this." The laptop shows a notice "Someone is asking you to unlock something." with a **Review** button. | Fig. 7B 724, 726, 728; step 4 |
| 5a | Sender decides: keep locked | Laptop: **Review**. The request lists what was not satisfied. Press **Keep it locked**. | The phone stays concealed and does not ask again for the same refusal. | Fig. 7B 734 |
| 5b | Sender decides: remove | With a fresh package (scenes 1 to 4 again), on the laptop tick the restriction and press **Remove selected** (or **Remove all restrictions**). | The phone shows the photo with both people present. | Step 5(ii); Fig. 7B 736 |
| 5c | Sender decides: replace | Same, but press **Edit restrictions**, set a new rule, and confirm. | The phone evaluates the new set; it shows the photo only if the new set is met. | Fig. 7C 750 |
| 6 | Withdraw | Laptop: Inbox, **Withdraw** on the sent item, then confirm. | The phone says "The sender withdrew this." and shows nothing. The item is marked Withdrawn. | FR-24 |
| 7 | Activity log | Laptop: **Activity**. | One row per recorded event with who, when and the outcome: displayed, concealed with the unmet restrictions, requests and answers. No pictures and no sensor data. | FR-17 |

Scenes 5b and 5c each start from a fresh package (scenes 1 to 4 again), because a removal or replacement
changes what that package allows for that viewer.

## One scene per restriction type

Each scene is a new package to the phone's account, with that one restriction switched on (the **Review**
step lists it). The sender's switch label is in bold.

| Type | Sender switch | Make it fail | Recipient sees |
|---|---|---|---|
| `NUM_VIEWERS` | **Limit how many people can look at once** (1) | A second face in view | "Someone else can see the screen." |
| `MAX_VIEWERS` | **Limit how many people can see it in total** | Different people take turns until the total passes the limit | "As many people as the sender allowed have already seen this." |
| `ALLOW_PEOPLE` | **Only these people may open it** | Open it from an account that is not on the list | "This was not sent to you." |
| `DENY_PEOPLE` | **Keep it from these people** | Open it from the named account | "The sender asked that you not see this." |
| `ALLOWED_LOCATION` | **Only open it near a place** (**Use my location**, radius in metres) | Open it outside the radius | "You are not in the place the sender allowed." |
| `NO_EXT_RECORDING` | **No other phone in view** | Hold another phone in the camera's view | "Another phone can be seen near the screen. Put it away to view this." |
| `NO_EXT_DISPLAY` | **No second screen or projector** | Open it on the laptop with a second monitor extended | "Disconnect the second screen to view this." On the phone it stays concealed; see the limits. |
| `RECORD_SA` | **Send me a picture if it stays locked for them** | The recipient agrees at open time, then a refusal happens | The unlock request on the laptop carries one small picture; without the recipient's agreement it carries none. |

Identity restrictions work by account name, not by face (`CLAUDE.md`, "Restriction status").

## When something goes wrong

- **Camera denied.** The viewer screen stays concealed and says the camera permission is needed. Allow the
  camera for the page in Chrome's site settings and reload. Fail-closed is the correct behaviour; show it
  if it happens.
- **Certificate warning on the phone, or "Secure context: NO".** The phone does not trust `rootCA.pem` yet,
  or the address is not one the certificate covers. Install the CA (README, "HTTPS for the phone") or run
  `npm run certs` again and restart the demo. The README lists two fallbacks (a Chrome flag, a tunnel) and
  says not to build the showcase on either.
- **The phone cannot reach the laptop at all.** Some venue networks stop devices talking to each other. The
  blueprint's fallback is the laptop's own hotspot with the phone joined to it; the repository does not record
  a hotspot name, and the certificate must cover the address the hotspot gives the laptop, so run
  `npm run certs` after the hotspot is up and then start the demo. This has not been rehearsed.
- **No live updates.** The status line under the top bar says "Reconnecting…". Nothing is shown to the viewer
  while it cannot reach the server; wait for "Live updates on".
- **Concealed and no reason.** Face the camera, keep it uncovered, and wait one check (2 s). No face in view
  conceals ("We cannot see you").

## Known limits

Say these plainly; `CLAUDE.md` ("Restriction status") and `ROADMAP.md` ("Open items") are the source.

- `VIEW_TOGETHER` is deferred. It needs face recognition, so it is hidden when composing and a set that
  contains it never opens.
- `NO_EXT_DISPLAY` cannot be answered on Android Chrome (no screen API), so on the phone it conceals and the
  sender can remove it. Mirroring and casting cannot be seen from a web page on any platform. It works on a
  desktop with one built-in screen.
- `NO_EXT_RECORDING` sees a phone only when the camera can see it, and only as the detector's `cell phone`
  label above its score threshold. The detector's accuracy has not been measured.
- A permit request carries control information only: which restrictions failed and who asked. The sensor
  summary and any picture are not sent, except the one picture under `RECORD_SA` with the recipient's consent.
- Photos only. A text message stays concealed ("Messages cannot be shown in this build yet").
- Device keys live in the browser's own storage; a browser is not a hardware keystore, and browser memory
  cannot be guaranteed erased after a conceal.
- One account per browser profile, one device per account, no offline operation.
- An empty frame conceals, so a viewer who looks away is refused until the camera sees them again.

Measured numbers (timing, false accepts and rejects) are in `TEST-RECORD.md`, recorded with the measurement
screen at `?demo=measure`; this script makes no claim about them.
