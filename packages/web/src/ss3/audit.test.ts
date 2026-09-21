import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditRecord, SourceEvent, ViewerState } from '@guarded-view/core';
import { AUDIT_LIMIT, auditRecords, recordDecision, resetAudit } from './audit.ts';

const ID = 'pkg-1';

function record(state: ViewerState, at = 1_000, packageId = ID): AuditRecord {
  return {
    at,
    packageId,
    viewerId: 'brian',
    state,
    allow: state === 'VISIBLE',
    unmet: state === 'VISIBLE' ? [] : ['NUM_VIEWERS'],
    latencyMs: 40,
  };
}

function sink(): { send: (id: string, e: SourceEvent) => Promise<void>; sent: Array<[string, SourceEvent]> } {
  const sent: Array<[string, SourceEvent]> = [];
  return {
    sent,
    send: (id, e) => {
      sent.push([id, e]);
      return Promise.resolve();
    },
  };
}

describe('SS3 audit', () => {
  beforeEach(() => {
    resetAudit();
  });

  it('NFR-12: keeps a record of every decision, capped at the most recent 500', () => {
    const { send } = sink();
    for (let i = 0; i < AUDIT_LIMIT + 100; i++) recordDecision(record('CONCEALED', i), send);
    const kept = auditRecords();
    expect(kept).toHaveLength(AUDIT_LIMIT);
    expect(kept[0]?.at).toBe(100);
    expect(kept.at(-1)?.at).toBe(AUDIT_LIMIT + 99);
  });

  it('FR-17, NFR-12: four ticks with two state changes send two events', () => {
    const { send, sent } = sink();
    for (const state of ['CONCEALED', 'VISIBLE', 'VISIBLE', 'CONCEALED'] as const) {
      recordDecision(record(state), send);
    }
    expect(auditRecords()).toHaveLength(4);
    expect(sent.map(([, e]) => e.kind)).toEqual(['DISPLAYED', 'CONCEALED']);
  });

  it('FR-17: a run of identical ticks posts nothing after the first change', () => {
    const { send, sent } = sink();
    for (let i = 0; i < 6; i++) recordDecision(record('VISIBLE', i), send);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.[1].kind).toBe('DISPLAYED');
  });

  it('FR-17: DISPLAYED on entering VISIBLE, CONCEALED with the unmet set on leaving', () => {
    const { send, sent } = sink();
    recordDecision(record('VISIBLE', 10), send);
    recordDecision(record('CONCEALED', 20), send);
    expect(sent[0]?.[1]).toEqual({ kind: 'DISPLAYED', at: 10, viewerId: 'brian' });
    expect(sent[1]?.[1]).toEqual({ kind: 'CONCEALED', at: 20, viewerId: 'brian', unmet: ['NUM_VIEWERS'] });
  });

  it('FR-23, FR-24: leaving VISIBLE for AWAITING, REVOKED or CLOSED posts CONCEALED once', () => {
    for (const leaving of ['AWAITING_SOURCE_PERMIT', 'REVOKED', 'CLOSED'] as const) {
      resetAudit();
      const { send, sent } = sink();
      recordDecision(record('VISIBLE', 1), send);
      recordDecision(record(leaving, 2), send);
      recordDecision(record(leaving, 3), send);
      expect(sent.map(([, e]) => e.kind)).toEqual(['DISPLAYED', 'CONCEALED']);
    }
  });

  it('FR-17: a session that never displays posts nothing', () => {
    const { send, sent } = sink();
    recordDecision(record('CONCEALED', 1), send);
    recordDecision(record('AWAITING_SOURCE_PERMIT', 2), send);
    recordDecision(record('CONCEALED', 3), send);
    expect(sent).toHaveLength(0);
    expect(auditRecords()).toHaveLength(3);
  });

  it('FR-17: two packages are tracked independently', () => {
    const { send, sent } = sink();
    recordDecision(record('VISIBLE', 1, 'pkg-a'), send);
    recordDecision(record('VISIBLE', 2, 'pkg-b'), send);
    recordDecision(record('CONCEALED', 3, 'pkg-a'), send);
    expect(sent.map(([id, e]) => `${id}:${e.kind}`)).toEqual([
      'pkg-a:DISPLAYED',
      'pkg-b:DISPLAYED',
      'pkg-a:CONCEALED',
    ]);
  });

  it('NFR-22: a send that fails is retried on the next tick and never throws into the caller', async () => {
    const sent: SourceEvent[] = [];
    let fail = true;
    const send = (_id: string, e: SourceEvent): Promise<void> => {
      sent.push(e);
      return fail ? Promise.reject(new Error('offline')) : Promise.resolve();
    };
    expect(() => recordDecision(record('VISIBLE', 1), send)).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    fail = false;
    recordDecision(record('VISIBLE', 2), send);
    expect(sent.map((e) => e.kind)).toEqual(['DISPLAYED', 'DISPLAYED']);
    await Promise.resolve();
    recordDecision(record('VISIBLE', 3), send);
    expect(sent).toHaveLength(2);
  });

  it('NFR-12: the in-memory record survives a failed send', async () => {
    const send = vi.fn(() => Promise.reject(new Error('offline')));
    recordDecision(record('VISIBLE', 1), send);
    await Promise.resolve();
    await Promise.resolve();
    expect(auditRecords()).toHaveLength(1);
  });
});
