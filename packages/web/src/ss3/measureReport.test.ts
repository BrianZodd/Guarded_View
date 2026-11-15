import { describe, expect, it } from 'vitest';
import { recordText, summarize, toCsv, toJson, type Meta, type TickRecord } from './measureReport.ts';

const meta: Meta = { phase: 'calibration', build: 'abc123', device: 'test device', browser: 'test browser', configuration: 'NUM_VIEWERS 1' };

const tick = (n: number, over: Partial<TickRecord> = {}): TickRecord => ({
  n, situation: 'one_viewer', startMs: n * 2000, gapMs: n === 1 ? null : 2010, cameraStatus: 'ok', faceCount: 1,
  faceScores: [0.9], objects: null, inferenceMs: 20, assessMs: 25, decisionMs: 30, allow: true, observed: 'ALLOW',
  unmet: [], state: 'VISIBLE', concealMs: null, changeToConcealMs: null, changeToRestoreMs: null, error: null, ...over,
});

describe('measurement report (NFR-01, NFR-02, NFR-07, NFR-08, NFR-10)', () => {
  it('summarises timings and counts gaps over 3000 ms', () => {
    const s = summarize([tick(1), tick(2, { gapMs: 3500, decisionMs: 2500 }), tick(3)]);
    expect(s.gapsAbove3s).toBe(1);
    expect(s.decisionsWithin2s).toEqual({ numerator: 2, denominator: 3 });
    expect(s.inferenceMs.count).toBe(3);
  });

  it('tallies only labelled ticks and treats a failed tick as no decision', () => {
    const s = summarize([
      tick(1), tick(2, { situation: 'settling' }),
      tick(3, { situation: 'two_people', allow: true, observed: 'ALLOW' }),
      tick(4, { situation: 'two_people', allow: false, observed: 'DENY' }),
      tick(5, { error: 'boom', allow: false, observed: 'UNKNOWN' }),
    ]);
    expect(s.confusion.falseReject).toMatchObject({ numerator: 0, denominator: 1 });
    expect(s.confusion.falseAccept).toMatchObject({ numerator: 1, denominator: 2 });
    expect(s.errors).toBe(1);
    expect(s.bySituation['settling']).toBeUndefined();
  });

  it('exports trials in the score-trials schema and carries no image field', () => {
    const json = JSON.parse(toJson(meta, [tick(1), tick(2, { situation: 'settling' }), tick(3, { changeToRestoreMs: 2100 })], '2026-01-01T00:00:00Z'));
    expect(json.trials).toEqual([
      { id: 't1', expected: 'ALLOW', observed: 'ALLOW', latencyMs: 30 },
      { id: 't3', expected: 'ALLOW', observed: 'ALLOW', latencyMs: 30, restoreMs: 2100 },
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
