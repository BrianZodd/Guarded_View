import { describe, expect, it } from 'vitest';
import type { AccountEntry, Jwk, RestrictionSet } from '@guarded-view/core';
import { importWrappingKey, linkIdentities } from './identityLinker.ts';

/*
 * WBS 10.3, the Identity Linker: every name the sender picked must resolve to a registered account,
 * and every recipient to a usable wrapping key, before anything can be sealed (FR-12). Real RSA keys
 * from Web Crypto, no mocks: the linker's whole job is to judge keys.
 */

const RSA_OAEP = { name: 'RSA-OAEP', publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' } as const;
const NO_RESTRICTIONS_ON_PEOPLE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };

/** A fresh RSA-OAEP key pair of `bits`, with its public half as the server would list it. */
async function rsaAccount(id: string, bits = 2048): Promise<{ entry: AccountEntry; privateKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ ...RSA_OAEP, modulusLength: bits }, true, ['wrapKey', 'unwrapKey']);
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as Jwk;
  return { entry: { id, wrappingKey: jwk }, privateKey: pair.privateKey };
}

/** The problems from a failed link, or a test failure if it succeeded. */
function problemsOf(result: Awaited<ReturnType<typeof linkIdentities>>): string[] {
  if (result.ok) throw new Error('expected the link to fail');
  return result.problems;
}

describe('identity linker (WBS 10.3)', () => {
  it('FR-12: resolves each recipient, in order, to a key that can only wrap', async () => {
    const brian = await rsaAccount('brian');
    const fergie = await rsaAccount('fergie');
    const result = await linkIdentities([fergie.entry, brian.entry], ['brian', 'fergie'], NO_RESTRICTIONS_ON_PEOPLE);
    if (!result.ok) throw new Error(result.problems.join('; '));

    expect(result.recipients.map((r) => r.id)).toEqual(['brian', 'fergie']);
    for (const { wrappingKey } of result.recipients) {
      expect(wrappingKey.type).toBe('public');
      expect(wrappingKey.extractable).toBe(false);
      expect(wrappingKey.usages).toEqual(['wrapKey']);
    }
  });

  it('FR-12: a linked key really is the recipient\'s: what it wraps, only their private key unwraps', async () => {
    const brian = await rsaAccount('brian');
    const result = await linkIdentities([brian.entry], ['brian'], NO_RESTRICTIONS_ON_PEOPLE);
    if (!result.ok) throw new Error(result.problems.join('; '));

    // A stand-in content key, extractable only so this test can compare bytes.
    const contentKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
    const wrapped = await crypto.subtle.wrapKey('raw', contentKey, result.recipients[0]!.wrappingKey, { name: 'RSA-OAEP' });
    const unwrapped = await crypto.subtle.unwrapKey('raw', wrapped, brian.privateKey, { name: 'RSA-OAEP' }, { name: 'AES-GCM' }, true, ['encrypt']);
    const before = new Uint8Array(await crypto.subtle.exportKey('raw', contentKey));
    const after = new Uint8Array(await crypto.subtle.exportKey('raw', unwrapped));
    expect([...after]).toEqual([...before]);
  });

  it('a recipient with no account stops the send and is named', async () => {
    const brian = await rsaAccount('brian');
    const problems = problemsOf(await linkIdentities([brian.entry], ['brian', 'bryan'], NO_RESTRICTIONS_ON_PEOPLE));
    expect(problems).toEqual(['“bryan” is not a registered account, so nothing can be sent to them.']);
  });

  it('refuses keys that are private, short, for another algorithm, not RSA, or malformed', async () => {
    const good = (await rsaAccount('x')).entry.wrappingKey;
    const short = (await rsaAccount('x', 1024)).entry.wrappingKey;
    const privatePair = await crypto.subtle.generateKey({ ...RSA_OAEP, modulusLength: 2048 }, true, ['wrapKey', 'unwrapKey']);
    const privateJwk = (await crypto.subtle.exportKey('jwk', privatePair.privateKey)) as Jwk;

    expect(await importWrappingKey(good)).not.toBe(null);
    expect(await importWrappingKey(short)).toBe(null); // 1024 bits is below the 2048 floor
    expect(await importWrappingKey(privateJwk)).toBe(null); // carries `d`, the private exponent
    expect(await importWrappingKey({ ...good, alg: 'RSA-OAEP' })).toBe(null); // RSA-OAEP with SHA-1
    expect(await importWrappingKey({ ...good, kty: 'EC' })).toBe(null);
    expect(await importWrappingKey({ kty: 'RSA', n: 'AQAB', e: 'AQAB' })).toBe(null);
    expect(await importWrappingKey({ kty: 'RSA' })).toBe(null);
  });

  it('a recipient whose key is unusable is named and nothing is linked', async () => {
    const brian = await rsaAccount('brian');
    const weak = await rsaAccount('fergie', 1024);
    const problems = problemsOf(await linkIdentities([brian.entry, weak.entry], ['brian', 'fergie'], NO_RESTRICTIONS_ON_PEOPLE));
    expect(problems).toEqual(['The key registered for “fergie” cannot protect content, so nothing can be sent to them.']);
  });

  it('FR-11: every name on an ALLOW_PEOPLE or DENY_PEOPLE list must be an account', async () => {
    const brian = await rsaAccount('brian');
    const fergie = await rsaAccount('fergie');
    const accounts = [brian.entry, fergie.entry];
    const set = (allow: string[], deny: string[]): RestrictionSet => ({
      version: 1,
      restrictions: [{ type: 'ALLOW_PEOPLE', people: allow }, { type: 'DENY_PEOPLE', people: deny }],
    });

    // Known names on both lists: fine.
    expect((await linkIdentities(accounts, ['brian'], set(['brian'], ['fergie']))).ok).toBe(true);
    // A typo on either list stops the send, allow list first.
    expect(problemsOf(await linkIdentities(accounts, ['brian'], set(['brian', 'brain'], ['fergi'])))).toEqual([
      '“brain” on the “only these people” list is not a registered account.',
      '“fergi” on the “keep it from” list is not a registered account, so that rule would keep nobody out.',
    ]);
  });

  it('lists every problem at once, recipients first and in the order given', async () => {
    const problems = problemsOf(await linkIdentities([], ['zed', 'amy'], {
      version: 1, restrictions: [{ type: 'DENY_PEOPLE', people: ['bob'] }],
    }));
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('“zed”');
    expect(problems[1]).toContain('“amy”');
    expect(problems[2]).toContain('“bob”');
  });
});
