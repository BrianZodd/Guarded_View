import { describe, expect, it } from 'vitest';
import type { AuditEntry, AuditKind } from '@guarded-view/core';
import { createSourceRequests } from '../ss1/sourceRequests.ts';
import { pendingRequests, restoreRequests } from './pendingRequests.ts';

/* FR-25: a permit request that reached the server while the sender was offline is rebuilt from the audit log. */

let seq = 0;
function row(kind: AuditKind, packageId: string, actorId: string, detail: Record<string, unknown>): AuditEntry {
  seq += 1;
  return { seq, at: 1000 + seq, packageId, actorId, kind, detail };
}
const request = (pkg: string, viewer: string, at: number, unmet: string[] = ['NUM_VIEWERS']) =>
  row('PERMIT_REQUEST', pkg, viewer, { kind: 'PERMIT_REQUEST', at, viewerId: viewer, unmet });
const answer = (pkg: string, viewer: string) => row('PERMIT_RESPONSE', pkg, 'amaurys', { viewerId: viewer, decision: 'DENY' });

describe('pendingRequests (FR-25)', () => {
  it('a request with no later answer is pending, carrying the unmet types and the recipient’s own timestamp', () => {
    expect(pendingRequests([request('p1', 'brian', 77, ['NUM_VIEWERS', 'NO_EXT_DISPLAY'])], new Set(['p1'])))
      .toEqual([{ packageId: 'p1', viewerId: 'brian', at: 77, unmet: ['NUM_VIEWERS', 'NO_EXT_DISPLAY'] }]);
  });

  it('an answer after the request settles it; a newer request after the answer is pending again', () => {
    expect(pendingRequests([request('p1', 'brian', 1), answer('p1', 'brian')], new Set(['p1']))).toEqual([]);
    const again = pendingRequests([request('p1', 'brian', 1), answer('p1', 'brian'), request('p1', 'brian', 9)], new Set(['p1']));
    expect(again.map((r) => r.at)).toEqual([9]);
  });

  it('an answer to one recipient leaves another recipient’s request pending', () => {
    const rows = [request('p1', 'brian', 1), request('p1', 'fergie', 2), answer('p1', 'brian')];
    expect(pendingRequests(rows, new Set(['p1'])).map((r) => r.viewerId)).toEqual(['fergie']);
  });

  it('only live packages the account sent count: not revoked ones, not other people’s', () => {
    const rows = [request('p1', 'brian', 1), request('p2', 'brian', 2), request('p3', 'brian', 3)];
    expect(pendingRequests(rows, new Set(['p1'])).map((r) => r.packageId)).toEqual(['p1']);
  });

  it('a row whose detail is malformed is skipped, never guessed at', () => {
    const rows = [
      row('PERMIT_REQUEST', 'p1', 'brian', { at: 1, viewerId: 'brian', unmet: ['MADE_UP'] }),
      row('PERMIT_REQUEST', 'p1', 'brian', { at: 'x', viewerId: 'brian', unmet: ['NUM_VIEWERS'] }),
      row('PERMIT_REQUEST', 'p1', 'brian', { at: 1, viewerId: 'fergie', unmet: ['NUM_VIEWERS'] }),
    ];
    expect(pendingRequests(rows, new Set(['p1']))).toEqual([]);
  });

  it('REFUSED rows never become requests: a refusal authorizes nothing and asks nothing', () => {
    const rows = [row('REFUSED', 'p1', 'brian', { kind: 'REFUSED', at: 1, viewerId: 'brian', unmet: ['NUM_VIEWERS'] })];
    expect(pendingRequests(rows, new Set(['p1']))).toEqual([]);
  });
});

describe('restoreRequests (FR-25)', () => {
  const sources = () => createSourceRequests(async () => {});
  const pkgs = (...list: { id: string; senderId: string; revoked: boolean }[]) => list as never;
  const api = (rows: AuditEntry[], packages: never) => ({ audit: async () => rows, inbox: async () => packages });
  const mine = pkgs({ id: 'p1', senderId: 'amaurys', revoked: false });

  it('feeds the same controller as a live push, and a live push of the same request makes no duplicate', async () => {
    const s = sources();
    s.receive({ channel: 'source', packageId: 'p1', event: { kind: 'PERMIT_REQUEST', at: 77, viewerId: 'brian', unmet: ['NUM_VIEWERS'] } });
    expect(await restoreRequests(api([request('p1', 'brian', 77)], mine), 'amaurys', s)).toBe(1);
    expect(s.list()).toHaveLength(1);
    // A second reconnect rebuilds the same thing and still changes nothing.
    await restoreRequests(api([request('p1', 'brian', 77)], mine), 'amaurys', s);
    expect(s.list()).toHaveLength(1);
  });

  it('puts a request that arrived while offline into the list', async () => {
    const s = sources();
    await restoreRequests(api([request('p1', 'brian', 5, ['NUM_VIEWERS', 'NO_EXT_DISPLAY'])], mine), 'amaurys', s);
    expect(s.list()).toEqual([{ packageId: 'p1', viewerId: 'brian', at: 5, unmet: ['NUM_VIEWERS', 'NO_EXT_DISPLAY'] }]);
  });

  it('a revoked package is not restored', async () => {
    const s = sources();
    await restoreRequests(api([request('p1', 'brian', 1)], pkgs({ id: 'p1', senderId: 'amaurys', revoked: true })), 'amaurys', s);
    expect(s.list()).toEqual([]);
  });

  it('a request the account made as a recipient on someone else’s package is not a request to it', async () => {
    const s = sources();
    await restoreRequests(api([request('p9', 'amaurys', 1)], pkgs({ id: 'p9', senderId: 'brian', revoked: false })), 'amaurys', s);
    expect(s.list()).toEqual([]);
  });

  it('skips a pair the caller says was answered after the read began', async () => {
    const s = sources();
    await restoreRequests(api([request('p1', 'brian', 1)], mine), 'amaurys', s, (p, v) => p === 'p1' && v === 'brian');
    expect(s.list()).toEqual([]);
  });

  it('a failed read leaves the controller as it was and rejects', async () => {
    const s = sources();
    await expect(restoreRequests({ audit: async () => { throw new Error('offline'); }, inbox: async () => [] }, 'amaurys', s)).rejects.toThrow();
    expect(s.list()).toEqual([]);
  });
});
