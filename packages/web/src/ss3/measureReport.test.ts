import { describe, expect, it } from 'vitest';
import { TICK_MS as CORE_TICK_MS } from '@guarded-view/core';
import { expectedFor, recordText, summarize, toCsv, toJson, type Meta, type TickRecord } from './measureReport.ts';
import { TICK_MS } from './useViewerSession.ts';

const meta: Meta = { phase: 'calibration', build: 'abc123', device: 'test device', browser: 'test browser', configuration: 'NUM_VIEWERS 1' };

const tick = (n: number, over: Partial<TickRecord> = {}): TickRecord => ({
  n, situation: 'one_viewer', expected: 'ALLOW', startMs: n * 2000, gapMs: n === 1 ? null : 2010, cameraStatus: 'ok', faceCount: 1,
  faceScores: [0.9], objects: null, inferenceMs: 20, assessMs: 25, decisionMs: 30, allow: true, observed: 'ALLOW',
  unmet: [], state: 'VISIBLE', concealMs: null, changeToConcealMs: null, changeToRestoreMs: null, error: null, ...over,
});

describe('measurement report (NFR-01, NFR-02, NFR-07, NFR-08, NFR-10)', () => {
  it('summarises timings and counts gaps over 3000 ms', () => {
    const s = summarize([tick(1), tick(2, { gapMs: 3500, decisionMs: 2500 }), tick(3)]);
    expect(s.gapsAbove3s).toBe(1);
    expect(s.decisionsWithin2s).toMatchObject({ numerator: 2, denominator: 3 });
    expect(s.inferenceMs.count).toBe(3);
  });

  it('tallies only labelled ticks and counts a tick that threw as a concealed legitimate viewer', () => {
    const s = summarize([
      tick(1), tick(2, { situation: 'settling', expected: null }),
      tick(3, { situation: 'two_people', expected: 'DENY', allow: true, observed: 'ALLOW' }),
      tick(4, { situation: 'two_people', expected: 'DENY', allow: false, observed: 'DENY' }),
      tick(5, { error: 'boom', allow: false, observed: 'UNKNOWN' }),
    ]);
    expect(s.confusion.falseReject).toMatchObject({ numerator: 1, denominator: 2 });
    expect(s.confusion.falseRejectErrored).toBe(1);
    expect(s.confusion.falseAccept).toMatchObject({ numerator: 1, denominator: 2 });
    expect(s.errors).toBe(1);
    expect(s.confusion.bySituation.map((r) => r.situation)).toEqual(['one_viewer', 'two_people']);
    // NFR-01: the tick that threw is in the denominator and not within 2 s.
    expect(s.decisionsWithin2s).toMatchObject({ numerator: 4, denominator: 5 });
  });

  it('NFR-07: nobody ticks do not dilute the unauthorized-viewer false-accept rate', () => {
    const ticks = [
      tick(1, { situation: 'two_people', expected: 'DENY', allow: true, observed: 'ALLOW' }),
      tick(2, { situation: 'two_people', expected: 'DENY', allow: false, observed: 'DENY' }),
      ...Array.from({ length: 98 }, (_, i) => tick(i + 3, { situation: 'nobody', expected: 'DENY', allow: false, observed: 'DENY' })),
    ];
    const s = summarize(ticks);
    expect(s.confusion.falseAccept).toMatchObject({ numerator: 1, denominator: 2, percent: 50 });
    expect(s.confusion.bySituation.find((r) => r.situation === 'nobody')?.wrong).toMatchObject({ numerator: 0, denominator: 98 });
    const text = recordText(meta, ticks, '2026-01-01');
    expect(text).toContain('NFR-07 false accept 1/2 (50%) over: 2 people in view');
    expect(text).toContain('Nobody in front of the screen (should be refused): 98 decided');
    expect(text).toContain('Rule: NFR-07 false accept');
  });

  it('a phone is only expected to be refused when NO_EXT_RECORDING is in the measured set', () => {
    expect(expectedFor('phone_pointed', false)).toBeNull();
    expect(expectedFor('phone_pointed', true)).toBe('DENY');
    expect(expectedFor('one_viewer', false)).toBe('ALLOW');
    const s = summarize([tick(1, { situation: 'phone_pointed', expected: expectedFor('phone_pointed', false), allow: true, observed: 'ALLOW' })]);
    expect(s.confusion.bySituation).toEqual([]);
  });

  it('refuses to export ticks that repeat a number, which would mix runs', () => {
    expect(() => toJson(meta, [tick(1), tick(1)], '2026-01-01T00:00:00Z')).toThrow(/mix runs/);
  });

  it('exports a tick that threw in a legitimate situation as a concealed trial and drops one in a refusal situation', () => {
    const json = JSON.parse(toJson(meta, [
      tick(1, { error: 'boom', allow: false, observed: 'UNKNOWN', decisionMs: 0, assessMs: 4000 }),
      tick(2, { situation: 'nobody', expected: 'DENY', error: 'boom', allow: false, observed: 'UNKNOWN' }),
    ], '2026-01-01T00:00:00Z'));
    expect(json.trials).toEqual([{ id: 't1', expected: 'ALLOW', observed: 'UNKNOWN', latencyMs: 4000, situation: 'one_viewer', errored: true }]);
  });

  it('NFR-02, NFR-10: the core tick interval is the one the viewer hook uses', () => {
    expect(CORE_TICK_MS).toBe(TICK_MS);
  });

  it('exports trials in the score-trials schema and carries no image field', () => {
    const json = JSON.parse(toJson(meta, [tick(1), tick(2, { situation: 'settling', expected: null }), tick(3, { changeToRestoreMs: 2100 })], '2026-01-01T00:00:00Z'));
    expect(json.trials).toEqual([
      { id: 't1', expected: 'ALLOW', observed: 'ALLOW', latencyMs: 30, situation: 'one_viewer' },
      { id: 't3', expected: 'ALLOW', observed: 'ALLOW', latencyMs: 30, situation: 'one_viewer', restoreMs: 2100 },
    ]);
    expect(json.phase).toBe('calibration');
    expect(Object.keys(json.ticks[0]).filter((k) => /frame|jpeg|box|image/i.test(k))).toEqual([]);
  });

  it('writes one CSV row per tick and quotes a cell that holds a comma', () => {
    const csv = toCsv([tick(1), tick(2, { error: 'a, b' })]).split('\n');
    expect(csv).toHaveLength(3);
    expect(csv[2]).toContain('"a, b"');
  });

  it('copy-ready text names the device, the counts and the unmeasured case', () => {
    expect(recordText(meta, [tick(1)], '2026-01-01')).toContain('Device: test device');
    expect(recordText(meta, [], '2026-01-01')).toContain('unmeasured (0 trials)');
  });
});
