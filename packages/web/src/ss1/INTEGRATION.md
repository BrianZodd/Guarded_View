# SS1 integration contract — Christopher, 2026-11-10

Implemented here: persistent device identity, challenge signing, recipient unwrapping, the key gate,
and a recipient-scoped source-request controller. These modules do not change SS4 screens or SS3's
session loop. They are not wired into App.tsx by this change.

## Device identity → SS4

`createDeviceIdentity()` uses secure-context IndexedDB. Its private ECDSA P-256 and RSA-OAEP keys
are non-extractable. Only public JWKs go to registration; account names are saved only after login
succeeds. The interface accepts the existing `createSenderApi()` without changing it.

```ts
import { createDeviceIdentity } from '../ss1/deviceIdentity.ts';
import { createSenderApi } from '../api.http.ts';

const device = createDeviceIdentity();
const api = createSenderApi(location.origin);
const savedAccount = await device.restore(api); // undefined means show sign-in/registration
// New account: await device.register(api, chosenName)
// Existing keys, retry after interrupted registration: await device.login(api, chosenName)
// Supply device.unwrap as the viewer's existing unwrap callback.
```

Disable concurrent login/registration controls in the UI. Surface storage and authentication errors;
never silently fall back to fake accounts, fresh keys or a different identity. If registration succeeds
but its login fails, retry **login with the same name and keys**, not registration with new keys.
One browser origin/profile stores one account. Separate users need separate devices or profiles.
Do not clear site data as a sign-out mechanism: it destroys access to previously delivered keys.
There is no account/key recovery or cross-device migration in this change.

IndexedDB is browser-managed storage, not Secure Enclave or hardware-backed storage. Non-extractable
means raw private bytes cannot be exported through Web Crypto, not that malicious same-origin code
cannot use the keys. Browser persistence and reload behavior still need a Chrome/Android field test.
Session tokens remain the HTTP client's responsibility and must not be persisted by this adapter.
On logout dispose of the client and push subscription, clear pending requests, and disarm the gate.

## Source requests → SS4 / backend transport

`createSourceRequests(send)` accepts authenticated source messages through `receive(message)`.
`list()` returns the pending requests, each with the situation summary and, under RECORD_SA with consent,
its one frame when it arrived live (a request rebuilt after the sender was offline has neither). REFUSED
notifications do not themselves authorize anything. `respond(packageId, viewerId, permit)` sends a chosen response and removes that request
only after the transport succeeds. Errors preserve it for retry. `clear()` is required on account
switch/logout. Lists are snapshots; the UI needs to refresh its view after receive/respond/clear.

The transport callback must POST the provided body to `/api/packages/:id/permit` with the current
sender's bearer token, refuse insecure non-loopback HTTP, and throw on every non-success response.
The body already includes `viewerId`. Do **not** route through the current two-argument
`ApiClient.respondPermit(id, permit)` until its owner adds recipient identity to that contract.
The server still validates that the caller owns the package and the target is a recipient.

Responses use the existing protocol:
- Permit/remove selected restrictions: `{ decision: 'REMOVE', remove: [...] }`.
- Update restrictions: `{ decision: 'REPLACE', restrictions: validatedSet }`.
- Deny: `{ decision: 'DENY' }`.
- Revoke the entire package is a separate endpoint, not a REMOVE response.

Keep ciphertext and its original authenticated restriction set unchanged. Source changes affect the
effective evaluation set, not the AES-GCM binding. Test DENY after an earlier grant and tighter REPLACE
while visible: SS3/SS4 must invalidate the previous permit and conceal/re-evaluate as required.

Requests are in-memory only. This module does not provide an offline sender queue or persist answers.
Amaurys's `amaurys/12.4-12.7-updates-integration` branch supplies saved recipient answers; integrate
that existing work separately. Sender UI, authenticated WebSocket wiring, and offline re-fetch are
team integration, not implemented here.

## Gate → SS3

`release(pkg, decision)` refuses non-ALLOW, UNKNOWN and malformed decisions and disarms on refusal.
`disarmGate()` cancels pending decryptions, clears owned plaintext, revokes the URL and drops the key
reference. Releasing again requires explicit `armGate()` with an authorized, non-extractable key.

`conceal()` deliberately keeps its existing contract: clear display/owned plaintext while retaining
the key. Changing that implicitly would break SS3's existing `keyArmed` bookkeeping.
To satisfy the planner's stricter **key dropped on every DENY**, SS3 must call `disarmGate()` for denied
or uncertain decisions (including while already concealed), cancel in-flight work, reset `keyArmed`,
and reacquire/rearm on the next ALLOW. Close/revoke already disarm in the existing loop. Test hidden
tabs, focus loss, stale async completions, restored ALLOW, revoked packages, and permit updates.
This change does not modify SS3, so the full viewer-level DENY lifecycle remains a handoff item.

JavaScript cannot guarantee erasure of CryptoKey/Blob backing memory. Do not claim hardware key
zeroization; the tested guarantees are owned-buffer overwrite, URL revocation and reference removal.

## Verification

Run from the repository root:

```sh
npm ci
npm run check
node --test scripts/christopher/*.test.mjs
npm run check-links
```

The extra Node tests use the real HTTP gateway, SQLite, WebSockets and Web Crypto with emulated
IndexedDB. They cover reload login, wrapped-key authorization, denial/rearm, targeted notification
responses and revocation. They do not establish real sensor accuracy, HTTPS device trust, UI wiring,
physical-device persistence, or patent sign-off. The normal test command does not include these
additional scripts; run the explicit Node command above as part of review.

Permit requests now carry the summary and, under RECORD_SA with consent, one frame (DECISIONS.md
2026-11-14); REFUSED, DISPLAYED and CONCEALED stay control-only. That supersedes the control-only scope
this change was written under; confirm it with Brian and Dr. Kalva before patent alignment sign-off.
