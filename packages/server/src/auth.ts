import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Jwk } from '@guarded-view/core';
import { verifyChallenge } from './challenge.ts';

/**
 * Challenge-response login and bearer tokens (FR-14). The logic is BLUEPRINT.md Stage 7's `auth.ts`
 * verbatim; only the `verifyChallenge` import points at the server's copy until Stage 3 lands.
 * A token is proof that the registered device signed a fresh nonce; it never grants a content key.
 */

// A nonce is only good for two minutes, so a captured one goes stale quickly.
export const CHALLENGE_TTL_MS = 2 * 60 * 1000;
// A login lasts twelve hours, about one demo day, before the device must sign a new nonce.
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * GET /api/auth/challenge/:id — hands out a random nonce for that account to sign. An unknown id gets a
 * nonce too, so the answer does not reveal which accounts exist, but nothing is stored for it: verify
 * fails for it exactly as before, and strangers cannot grow the table.
 */
// nova: no per-client rate limit on challenges or registrations (needs a trusted client address) — add one at the proxy or per-IP in router.ts before a public deployment.
export function issueChallenge(db: DatabaseSync, id: string, now = Date.now()): string {
  // 32 random bytes (256 bits) cannot be guessed, encoded as URL-safe text.
  const nonce = randomBytes(32).toString('base64url');
  if (!db.prepare('SELECT 1 FROM identities WHERE id = ?').get(id)) return nonce;
  // Expired nonces go on every issue, so the table never outgrows two minutes of real logins.
  db.prepare('DELETE FROM challenges WHERE expires_at < ?').run(now);
  // Remember which account the nonce was issued to and when it expires.
  db.prepare('INSERT INTO challenges (id, nonce, expires_at) VALUES (?, ?, ?)').run(id, nonce, now + CHALLENGE_TTL_MS);
  return nonce;
}

/** FR-14: a session exists only after the registered device signed a fresh nonce. */
export async function verifyAndIssueToken(
  db: DatabaseSync, id: string, nonce: string, signature: string, now = Date.now(),
): Promise<{ token: string; expiresAt: number } | null> {
  // Look up the challenge; it must have been issued to this same account.
  const row = db.prepare('SELECT expires_at FROM challenges WHERE id = ? AND nonce = ?').get(id, nonce) as { expires_at: number } | undefined;
  // Delete it before checking anything, so each nonce can be tried once (no replay).
  db.prepare('DELETE FROM challenges WHERE nonce = ?').run(nonce);
  // Unknown or expired challenge: refuse.
  if (!row || row.expires_at < now) return null;
  // Fetch the public signing key the device registered.
  const ident = db.prepare('SELECT signing_jwk FROM identities WHERE id = ?').get(id) as { signing_jwk: string } | undefined;
  // No such account: refuse.
  if (!ident) return null;
  // The signature must verify against that registered key.
  const okSig = await verifyChallenge(nonce, signature, JSON.parse(ident.signing_jwk) as Jwk);
  if (!okSig) return null;
  // Issue an unguessable random token (an opaque id, not a JWT; the server looks it up).
  const token = randomBytes(32).toString('base64url');
  const expiresAt = now + SESSION_TTL_MS;
  // Store the session so authenticate() can find it later.
  db.prepare('INSERT INTO sessions (token, id, expires_at) VALUES (?, ?, ?)').run(token, id, expiresAt);
  return { token, expiresAt };
}

/** Reads `Authorization: Bearer <token>` and returns the account id, or null if missing, unknown or expired. */
export function authenticate(db: DatabaseSync, authorization: string | undefined, now = Date.now()): string | null {
  // Only the Bearer scheme is accepted; anything else counts as no token.
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
  if (!token) return null;
  // Find the session the token belongs to.
  const row = db.prepare('SELECT id, expires_at FROM sessions WHERE token = ?').get(token) as { id: string; expires_at: number } | undefined;
  // Valid only if it exists and has not expired yet.
  return row && row.expires_at > now ? row.id : null;
}

/** Deletes expired challenges and sessions so the tables do not grow forever. Runs with the hourly audit prune. */
export function pruneAuth(db: DatabaseSync, now = Date.now()): number {
  // Challenges that were issued but never used.
  const challenges = db.prepare('DELETE FROM challenges WHERE expires_at < ?').run(now);
  // Sessions whose token can no longer authenticate anyway.
  const sessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  return Number(challenges.changes) + Number(sessions.changes);
}
