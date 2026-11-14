import { describe, it } from 'vitest';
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
