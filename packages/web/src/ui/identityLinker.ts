import { hasRestriction, type AccountEntry, type Jwk, type RestrictionSet } from '@guarded-view/core';

/**
 * WBS 10.3, the Identity Linker: turns the names a sender picked into the identity records the
 * package points at. Every recipient becomes a registered account plus a wrapping key ready for the
 * Package Binder (10.4), and every name on an ALLOW_PEOPLE or DENY_PEOPLE list must be a registered
 * account, because those restrictions are enforced by account (FR-12; patent col. 5 l. 40).
 * Any problem stops the send: a package is never sealed for a name the linker could not resolve.
 */

// Wrapping keys are RSA-OAEP with SHA-256 and at least 2048 bits, the same rule the server applies
// when a device registers (packages/server/src/accounts.ts).
const WRAPPING_ALGORITHM = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;
const MIN_RSA_BITS = 2048;

/** A recipient the package can be sealed for: their account id and their imported public key. */
export interface LinkedRecipient {
  id: string;
  /** Public, non-extractable, usable only to wrap a content key for this person. */
  wrappingKey: CryptoKey;
}

/** Either every name resolved, or the plain-language reasons why not. */
export type LinkResult =
  | { ok: true; recipients: LinkedRecipient[] }
  | { ok: false; problems: string[] };

/**
 * Imports one account's wrapping key, or returns null if it is not a public RSA-OAEP key of at least
 * 2048 bits. The server already checked this at registration; the sender checks again because the
 * key is what decides who can open the package.
 */
// nova: the key is trusted as the server lists it (no fingerprint comparison between devices) — a
// later task can show each recipient's key fingerprint so two people can compare it in person.
export async function importWrappingKey(jwk: Jwk): Promise<CryptoKey | null> {
  // `d` is the private part of an RSA JWK; a public account list must never contain it.
  if (jwk.kty !== 'RSA' || 'd' in jwk) return null;
  // If the key names an algorithm, it must be the one the binder will wrap with.
  if (jwk.alg !== undefined && jwk.alg !== 'RSA-OAEP-256') return null;
  try {
    // Only the public members are passed on, and the key can do one thing: wrap a content key.
    const publicPart = { kty: 'RSA', n: jwk['n'] as string, e: jwk['e'] as string, alg: 'RSA-OAEP-256' };
    const key = await crypto.subtle.importKey('jwk', publicPart, WRAPPING_ALGORITHM, false, ['wrapKey']);
    // A short RSA key imports without error but is too weak to protect a content key.
    const bits = (key.algorithm as { modulusLength?: number }).modulusLength ?? 0;
    return bits >= MIN_RSA_BITS ? key : null;
  } catch {
    // Missing or malformed n/e: not a usable key.
    return null;
  }
}

/**
 * Resolves `recipients` and the people named in `set` against the account list. Recipients come
 * back in the order given, each with its imported key; any unknown name or unusable key makes the
 * whole result a failure listing every problem found.
 */
export async function linkIdentities(accounts: AccountEntry[], recipients: string[], set: RestrictionSet): Promise<LinkResult> {
  // Look-up table from account id to its entry.
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const problems: string[] = [];

  // Recipients: each must be an account with a usable key. Keys are imported in parallel, and each
  // recipient's outcome is either its linked record or the reason it failed, kept in the order given.
  const outcomes = await Promise.all(recipients.map(async (id): Promise<LinkedRecipient | string> => {
    const account = byId.get(id);
    if (!account) return `“${id}” is not a registered account, so nothing can be sent to them.`;
    const wrappingKey = await importWrappingKey(account.wrappingKey);
    if (!wrappingKey) return `The key registered for “${id}” cannot protect content, so nothing can be sent to them.`;
    return { id, wrappingKey };
  }));
  const linked: LinkedRecipient[] = [];
  for (const outcome of outcomes) {
    if (typeof outcome === 'string') problems.push(outcome);
    else linked.push(outcome);
  }

  // People lists: these are checked by account when the package is opened, so a name that is not an
  // account is a typo at best, and on the deny list it would silently keep nobody out.
  const allow = hasRestriction(set, 'ALLOW_PEOPLE');
  for (const person of allow?.people ?? []) {
    if (!byId.has(person)) problems.push(`“${person}” on the “only these people” list is not a registered account.`);
  }
  const deny = hasRestriction(set, 'DENY_PEOPLE');
  for (const person of deny?.people ?? []) {
    if (!byId.has(person)) problems.push(`“${person}” on the “keep it from” list is not a registered account, so that rule would keep nobody out.`);
  }

  // Fail closed: one problem anywhere and nothing is handed on to be sealed.
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, recipients: linked };
}
