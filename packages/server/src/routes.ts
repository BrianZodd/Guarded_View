import { RESTRICTION_TYPES, type AuthVerifyRequest } from '@guarded-view/core';
import { sourceEvent, respondPermit, requestKey } from './notifications.ts';
import { register, users } from './accounts.ts';
import { issueChallenge, verifyAndIssueToken } from './auth.ts';
import { getPackage, inbox, revoke, upload } from './packages.ts';
import { HttpError, json, readJson, type Handler, type Route } from './router.ts';

/**
 * The route table: every route in protocol.ts's header comment, and whether it needs a token.
 * WBS 12.1 built the gateway's own routes (health and the two auth steps); 12.5 added accounts
 * (accounts.ts) and 12.2-12.4 the package store and revocation (packages.ts). The rest are
 * registered so the gate already guards them, and answer 501 until their task lands.
 */

// Account ids are short user-chosen names like "brian"; anything longer is refused before touching the database.
const MAX_ID_LENGTH = 64;

/** True for a non-empty string of at most `max` characters. */
function isShortString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

/** Checks the POST /api/auth/verify body has the three strings AuthVerifyRequest needs, and nothing oversized. */
export function parseVerifyRequest(body: unknown): AuthVerifyRequest {
  // Must be a JSON object, not an array, string or null.
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'expected a JSON object');
  const { id, nonce, signature } = body as Record<string, unknown>;
  // A nonce is 43 characters and a P-256 signature 86, so 256 is generous for both.
  if (!isShortString(id, MAX_ID_LENGTH) || !isShortString(nonce, 256) || !isShortString(signature, 256)) {
    throw new HttpError(400, 'id, nonce and signature must be non-empty strings');
  }
  return { id, nonce, signature };
}

/** GET /api/health: a liveness check that also shows the frozen restriction types (public). */
const health: Handler = ({ res }) => {
  json(res, 200, { ok: true, now: Date.now(), restrictionTypes: RESTRICTION_TYPES, node: process.version });
};

/**
 * GET /api/auth/challenge/:id: step 1 of login, returns `{ nonce }` for the device to sign (public).
 * Deliberately answers the same for unknown ids, so the route does not reveal which accounts exist.
 */
const challenge: Handler = ({ res, db, params }) => {
  const id = params['id'] ?? '';
  // Reject empty or absurdly long ids up front.
  if (!isShortString(id, MAX_ID_LENGTH)) throw new HttpError(400, 'invalid account id');
  json(res, 200, { nonce: issueChallenge(db, id) });
};

/** POST /api/auth/verify: step 2 of login, trades a signed nonce for `{ token, expiresAt }` (public, FR-14). */
const verify: Handler = async ({ req, res, db }) => {
  // Read and check the body shape first.
  const { id, nonce, signature } = parseVerifyRequest(await readJson(req));
  // Checks the nonce is fresh and unused and the signature is from the registered key.
  const session = await verifyAndIssueToken(db, id, nonce, signature);
  // One vague 401 for every failure, so the response does not say which check failed.
  if (!session) return json(res, 401, { error: 'verification failed' });
  json(res, 200, session);
};

// nova: 501 for routes owned by later tasks (the Stage 7 key broker, viewer totals, WBS 12.6
// notifications and the audit read) — each task swaps `notYet` for its handler; the path and access
// level here already match protocol.ts.
const notYet: Handler = ({ res }) => json(res, 501, { error: 'not implemented yet' });

/** The full table. `access: 'public'` only where protocol.ts says so; everything else needs a Bearer token. */
export const routes: Route[] = [
  // Open without a token.
  { method: 'GET', path: '/api/health', access: 'public', handler: health },
  { method: 'POST', path: '/api/identity/register', access: 'public', handler: register },
  { method: 'GET', path: '/api/auth/challenge/:id', access: 'public', handler: challenge },
  { method: 'POST', path: '/api/auth/verify', access: 'public', handler: verify },
  // Behind the token gate.
  { method: 'GET', path: '/api/users', access: 'token', handler: users },
  { method: 'POST', path: '/api/packages', access: 'token', handler: upload },
  { method: 'GET', path: '/api/inbox', access: 'token', handler: inbox },
  { method: 'GET', path: '/api/packages/:id', access: 'token', handler: getPackage },
  { method: 'POST', path: '/api/packages/:id/key', access: 'token', handler: requestKey },
  { method: 'POST', path: '/api/packages/:id/revoke', access: 'token', handler: revoke },
  { method: 'POST', path: '/api/packages/:id/events', access: 'token', handler: sourceEvent },
  { method: 'POST', path: '/api/packages/:id/viewers', access: 'token', handler: notYet },
  { method: 'POST', path: '/api/packages/:id/permit', access: 'token', handler: respondPermit },
  { method: 'GET', path: '/api/audit', access: 'token', handler: notYet },
];
