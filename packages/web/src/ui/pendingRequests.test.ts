import { describe, expect, it } from 'vitest';
import type { OpenPermitRequest } from '@guarded-view/core';
import { createSourceRequests } from '../ss1/sourceRequests.ts';
import { restoreRequests } from './pendingRequests.ts';

/* FR-25: a permit request that reached the server while the sender was offline is read back from it. */

const request = (packageId: string, viewerId: string, at: number, unmet: OpenPermitRequest['unmet'] = ['NUM_VIEWERS']): OpenPermitRequest =>
  ({ packageId, viewerId, at, unmet });

describe('restoreRequests (FR-25)', () => {
  const sources = () => createSourceRequests(async () => {});
  const api = (...open: OpenPermitRequest[]) => ({ openRequests: async () => open });

  it('feeds the same controller as a live push, and a live push of the same request makes no duplicate', async () => {
    const s = sources();
    s.receive({ channel: 'source', packageId: 'p1', event: { kind: 'PERMIT_REQUEST', at: 77, viewerId: 'brian', unmet: ['NUM_VIEWERS'] } });
    expect(await restoreRequests(api(request('p1', 'brian', 77)), s)).toBe(1);
    expect(s.list()).toHaveLength(1);
    // A second reconnect rebuilds the same thing and still changes nothing.
    await restoreRequests(api(request('p1', 'brian', 77)), s);
    expect(s.list()).toHaveLength(1);
  });

  it('puts a request that arrived while offline into the list, with the unmet types and the recipient’s own timestamp', async () => {
    const s = sources();
    await restoreRequests(api(request('p1', 'brian', 5, ['NUM_VIEWERS', 'NO_EXT_DISPLAY'])), s);
    expect(s.list()).toEqual([{ packageId: 'p1', viewerId: 'brian', at: 5, unmet: ['NUM_VIEWERS', 'NO_EXT_DISPLAY'] }]);
  });

  it('skips a pair the caller says was answered after the read began', async () => {
    const s = sources();
    await restoreRequests(api(request('p1', 'brian', 1)), s, (p, v) => p === 'p1' && v === 'brian');
    expect(s.list()).toEqual([]);
  });

  it('an entry the controller refuses is dropped and the rest are still fed', async () => {
    const throwing = { receive: (m: unknown) => { if ((m as { packageId: string }).packageId === 'bad') throw new Error('refused'); } };
    expect(await restoreRequests(api(request('bad', 'brian', 1), request('p1', 'brian', 2)), throwing)).toBe(1);
  });

  it('FR-25: a request the server no longer lists as open (answered or withdrawn elsewhere) leaves the list', async () => {
    const s = sources();
    s.receive({ channel: 'source', packageId: 'p1', event: { kind: 'PERMIT_REQUEST', at: 1, viewerId: 'brian', unmet: ['NUM_VIEWERS'] } });
    s.receive({ channel: 'source', packageId: 'p1', event: { kind: 'PERMIT_REQUEST', at: 2, viewerId: 'fergie', unmet: ['NUM_VIEWERS'] } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await restoreRequests(api(request('p1', 'fergie', 2)), s);
    expect(s.list().map((r) => r.viewerId)).toEqual(['fergie']);
  });

  it('a failed read leaves the controller as it was and rejects', async () => {
    const s = sources();
    await expect(restoreRequests({ openRequests: async () => { throw new Error('offline'); } }, s)).rejects.toThrow();
    expect(s.list()).toEqual([]);
  });
});
