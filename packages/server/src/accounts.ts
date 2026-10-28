import type { webcrypto } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { DeviceIdentity, Jwk } from '@guarded-view/core';
import { HttpError, json, readJson, type Handler } from './router.ts';

/**
 * WBS 12.5, the identity and account service: a device registers the public halves of its two keys
 * under an account name, and senders read the account list to pick recipients. The server keeps
 * public keys only; a request that carries a private key is refused, never stored.
 */

// Account names are lowercase so "Brian" and "brian" can never be two different people. Letters,
// digits and . _ @ - are allowed (the patent lists email addresses as identifiers), 1 to 64 characters.
export const ACCOUNT_ID_PATTERN = /^[a-z0-9][a-z0-9._@-]{0,63}$/;
// Device signing keys are ECDSA on the P-256 curve (envelope.ts, DeviceIdentity).
const SIGNING_ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;
// Wrapping keys are RSA-OAEP with SHA-256, at least 2048 bits.
const WRAPPING_ALGORITHM = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;
const MIN_RSA_BITS = 2048;

/** True for a plain JSON object (not null, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks a signing key and returns only its public fields. Importing it with Web Crypto is the real
 * test: anything that is not a P-256 public key fails to import.
 */
async function publicSigningKey(input: unknown): Promise<Jwk> {
  // `d` is the private part of a JWK; a device must never send it.
  if (!isRecord(input) || 'd' in input) throw new HttpError(400, 'signingKey must be a public ECDSA P-256 key');
  // Copy just the four public members, dropping anything else the client sent.
  const clean = { kty: input['kty'], crv: input['crv'], x: input['x'], y: input['y'] } as Jwk;
  try {
    await crypto.subtle.importKey('jwk', clean as webcrypto.JsonWebKey, SIGNING_ALGORITHM, false, ['verify']);
  } catch {
    throw new HttpError(400, 'signingKey must be a public ECDSA P-256 key');
  }
  return clean;
}

/** Checks a wrapping key (RSA-OAEP, SHA-256, 2048 bits or more) and returns only its public fields. */
async function publicWrappingKey(input: unknown): Promise<Jwk> {
  const refusal = new HttpError(400, 'wrappingKey must be a public RSA-OAEP key of at least 2048 bits');
  if (!isRecord(input) || 'd' in input) throw refusal;
  // If the key names an algorithm it has to be the one the sender will wrap with.
  if (input['alg'] !== undefined && input['alg'] !== 'RSA-OAEP-256') throw refusal;
  // Keep the modulus and exponent, and record the algorithm so the key cannot be reused with another.
  const clean = { kty: input['kty'], n: input['n'], e: input['e'], alg: 'RSA-OAEP-256' } as Jwk;
  try {
    const key = await crypto.subtle.importKey('jwk', clean as webcrypto.JsonWebKey, WRAPPING_ALGORITHM, true, ['wrapKey']);
    // A short RSA key imports fine but is too weak to protect a content key.
    if (((key.algorithm as { modulusLength?: number }).modulusLength ?? 0) < MIN_RSA_BITS) throw refusal;
  } catch {
    throw refusal;
  }
  return clean;
}

/** Validates the POST /api/identity/register body into a DeviceIdentity that holds public keys only. */
export async function parseIdentity(body: unknown): Promise<DeviceIdentity> {
  if (!isRecord(body)) throw new HttpError(400, 'expected a JSON object');
  const id = body['id'];
  if (typeof id !== 'string' || !ACCOUNT_ID_PATTERN.test(id)) {
    throw new HttpError(400, 'id must be 1 to 64 lowercase letters, digits or . _ @ -');
  }
  return { id, signingKey: await publicSigningKey(body['signingKey']), wrappingKey: await publicWrappingKey(body['wrappingKey']) };
}

/** Stores a new identity. Returns false, changing nothing, if the name is already registered. */
export function registerIdentity(db: DatabaseSync, identity: DeviceIdentity, now = Date.now()): boolean {
  // INSERT OR IGNORE makes "check the name is free" and "take it" one step, so two devices cannot both win.
  const result = db.prepare('INSERT OR IGNORE INTO identities (id, signing_jwk, wrapping_jwk, created_at) VALUES (?, ?, ?, ?)')
    .run(identity.id, JSON.stringify(identity.signingKey), JSON.stringify(identity.wrappingKey), now);
  return Number(result.changes) === 1;
}

/** One line of the account list: who they are and the public key a sender wraps content keys for. */
export interface AccountEntry {
  id: string;
  wrappingKey: Jwk;
}

/** Every registered account, in name order. Signing keys are left out; only the server needs those. */
export function listAccounts(db: DatabaseSync): AccountEntry[] {
  const rows = db.prepare('SELECT id, wrapping_jwk FROM identities ORDER BY id').all() as { id: string; wrapping_jwk: string }[];
  return rows.map((row) => ({ id: row.id, wrappingKey: JSON.parse(row.wrapping_jwk) as Jwk }));
}

/** POST /api/identity/register (public): 201 on success, 409 if the name is taken, 400 for bad input. */
export const register: Handler = async ({ req, res, db }) => {
  const identity = await parseIdentity(await readJson(req));
  // One device per account (BLUEPRINT.md Stage 6): a second registration never replaces the first.
  if (!registerIdentity(db, identity)) return json(res, 409, { error: 'that name is taken' });
  json(res, 201, { id: identity.id });
};

/** GET /api/users (token): the account list with wrapping keys, as BLUEPRINT.md Stage 7 specifies. */
export const users: Handler = ({ res, db }) => {
  json(res, 200, { users: listAccounts(db) });
};
