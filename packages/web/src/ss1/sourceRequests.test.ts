// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createSourceRequests } from './sourceRequests.ts';

const request = (viewerId = 'alice', at = 1) => ({ channel: 'source', packageId: 'p1',
  event: { kind: 'PERMIT_REQUEST', at, viewerId, unmet: ['NUM_VIEWERS'] } });

it('FR-25: source responses target exactly one recipient and preserve other requests', async () => {
  const send = vi.fn(async () => {});
  const controller = createSourceRequests(send);
  controller.receive(request()); controller.receive(request('bob'));
  await controller.respond('p1', 'alice', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
  expect(send).toHaveBeenCalledWith('p1', { viewerId: 'alice', decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
  expect(controller.list().map(r => r.viewerId)).toEqual(['bob']);
  await controller.respond('p1', 'bob', { decision: 'REPLACE', restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] } });
  expect(send).toHaveBeenLastCalledWith('p1', { viewerId: 'bob', decision: 'REPLACE', restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] } });
  await expect(controller.respond('p1', 'other', { decision: 'DENY' })).rejects.toThrow('no pending');
});

it('FR-25: failed response stays retryable and DENY is sent explicitly', async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const controller = createSourceRequests(send);
  controller.receive(request());
  await expect(controller.respond('p1', 'alice', { decision: 'DENY' })).rejects.toThrow('offline');
  expect(controller.list()).toHaveLength(1);
  await controller.respond('p1', 'alice', { decision: 'DENY' });
  expect(send).toHaveBeenLastCalledWith('p1', { viewerId: 'alice', decision: 'DENY' });
  expect(controller.list()).toHaveLength(0);
});

it('FR-25: a late answer cannot erase a newer request or race another answer', async () => {
  let finish!: () => void;
  const controller = createSourceRequests(() => new Promise<void>(resolve => { finish = resolve; }));
  controller.receive(request());
  const response = controller.respond('p1', 'alice', { decision: 'DENY' });
  controller.receive(request('alice', 2));
  await expect(controller.respond('p1', 'alice', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] })).rejects.toThrow('already sending');
  finish(); await response;
  expect(controller.list()[0]!.at).toBe(2);
  controller.receive(request('alice', 1));
  expect(controller.list()[0]!.at).toBe(2);
  controller.clear();
  expect(controller.list()).toHaveLength(0);
});

it('NFR-23: sensor fields are rejected and caller mutation cannot change stored control data', () => {
  const controller = createSourceRequests(async () => {});
  const input = request();
  expect(() => controller.receive({ ...input, event: { ...input.event, frameJpeg: 'sensitive' } })).toThrow('unexpected');
  controller.receive(input);
  input.event.unmet.length = 0;
  controller.list()[0]!.unmet.length = 0;
  expect(controller.list()[0]!.unmet).toEqual(['NUM_VIEWERS']);
});

it('FR-25: invalid replacement restrictions never reach the transport', async () => {
  const send = vi.fn(async () => {});
  const controller = createSourceRequests(send);
  controller.receive(request());
  await expect(controller.respond('p1', 'alice', { decision: 'REPLACE', restrictions: { version: 1, restrictions: [] } })).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  expect(controller.list()).toHaveLength(1);
});

const SUMMARY = { at: 5, faceCount: 2, topScore: 0.9, location: { status: 'ok', lat: 26.37, lon: -80.1, accuracyM: 12 } };
const FRAME = '_9j_AAAA';
const withSituation = (extra: Record<string, unknown> = {}, viewerId = 'alice', at = 1) => ({ channel: 'source', packageId: 'p1',
  event: { kind: 'PERMIT_REQUEST', at, viewerId, unmet: ['NUM_VIEWERS'], summary: SUMMARY, ...extra } });

it('patent 728, FR-25: a request keeps its summary and its one frame in memory, and answering drops both', async () => {
  const controller = createSourceRequests(async () => {});
  controller.receive(withSituation({ frameJpeg: FRAME }));
  expect(controller.list()[0]).toMatchObject({ summary: SUMMARY, frameJpeg: FRAME });
  controller.list()[0]!.summary!.faceCount = 9;
  expect(controller.list()[0]!.summary!.faceCount).toBe(2);
  await controller.respond('p1', 'alice', { decision: 'DENY' });
  expect(controller.list()).toEqual([]);
});

it('invariant 4: a newer request without a frame replaces an older one that had it, and clear() drops it', () => {
  const controller = createSourceRequests(async () => {});
  controller.receive(withSituation({ frameJpeg: FRAME }, 'alice', 1));
  controller.receive(withSituation({}, 'alice', 2));
  expect(controller.list()[0]!.frameJpeg).toBeUndefined();
  controller.receive(withSituation({ frameJpeg: FRAME }, 'alice', 3));
  controller.clear();
  expect(controller.list()).toEqual([]);
});

it('NFR-23: only a well-formed summary and a small JPEG are accepted; a frame needs its summary; other fields are refused', () => {
  const controller = createSourceRequests(async () => {});
  expect(() => controller.receive(withSituation({ summary: { ...SUMMARY, boxes: [] } }))).toThrow();
  expect(() => controller.receive(withSituation({ summary: 'faces' }))).toThrow();
  expect(() => controller.receive(withSituation({ frameJpeg: 'sensitive' }))).toThrow('unexpected');
  expect(() => controller.receive(withSituation({ frameJpeg: `_9j_${'A'.repeat(50_000)}` }))).toThrow('unexpected');
  const { summary: _gone, ...bare } = withSituation({ frameJpeg: FRAME }).event;
  expect(() => controller.receive({ channel: 'source', packageId: 'p1', event: bare })).toThrow('unexpected');
  expect(() => controller.receive(withSituation({ plaintext: 'x' }))).toThrow('unexpected');
  expect(controller.list()).toEqual([]);
});

it('FR-25: a request rebuilt from the server has no summary, and is kept beside one that has it', () => {
  const controller = createSourceRequests(async () => {});
  controller.receive(request('bob', 4));
  controller.receive(withSituation({}, 'alice', 5));
  expect(controller.list().map((r) => [r.viewerId, r.summary === undefined])).toEqual([['bob', true], ['alice', false]]);
});

it('FR-25: requests the server no longer lists as open are dropped, unless they arrived after the read began', () => {
  vi.useFakeTimers();
  try {
    const controller = createSourceRequests(async () => {});
    vi.setSystemTime(1000);
    controller.receive(request('alice', 1));
    controller.receive(request('bob', 2));
    vi.setSystemTime(2000);
    const readFrom = 2000;
    controller.receive(request('carol', 3));
    controller.retain([{ packageId: 'p1', viewerId: 'bob' }], readFrom);
    expect(controller.list().map((r) => r.viewerId)).toEqual(['bob', 'carol']);
  } finally {
    vi.useRealTimers();
  }
});
