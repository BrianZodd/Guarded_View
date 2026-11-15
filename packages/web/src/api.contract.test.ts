import { describe, expect, it } from 'vitest';
import { createFakeServer } from './api.fake.ts';
import { CONTRACT_ACCOUNTS, contractCases } from './api.contract.ts';

/* The in-memory fake held to the shared ApiClient contract; packages/server/src/contract.test.ts runs the same cases against the real client. */

describe('ApiClient contract, in-memory fake', () => {
  for (const { name, run } of contractCases) {
    it(name, async () => {
      const server = createFakeServer([...CONTRACT_ACCOUNTS]);
      await run({ client: async (id) => server.as(id) });
    });
  }
});

describe('in-memory fake, membership', () => {
  it('FR-15: names such as toString are not recipients, whoever asks', async () => {
    const server = createFakeServer([...CONTRACT_ACCOUNTS, 'toString']);
    const sender = server.as('amaurys');
    const sealed = server.as('amaurys').sent;
    const id = crypto.randomUUID();
    await sender.send({
      id, senderId: 'amaurys', createdAt: 1, contentType: 'text/plain', title: 'Plans', restrictions: { version: 1, restrictions: [] },
      restrictionDigest: 'd', iv: 'i', ciphertext: 'c', recipients: { brian: 'k' },
    });
    expect(sealed).toHaveLength(1);
    for (const name of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      const other = server.as(name);
      expect(await other.inbox()).toEqual([]);
      await expect(other.getPackage(id)).rejects.toMatchObject({ status: 403 });
      expect(await other.requestKey(id)).toEqual({ refused: true, reason: 'NOT_RECIPIENT' });
      await expect(other.reportViewers(id, 1)).rejects.toMatchObject({ status: 403 });
    }
    await expect(sender.respondPermit(id, 'toString', { decision: 'DENY' })).rejects.toMatchObject({ status: 403 });
  });
});
