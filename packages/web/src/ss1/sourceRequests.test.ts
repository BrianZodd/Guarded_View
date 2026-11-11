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
