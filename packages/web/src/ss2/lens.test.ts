import { describe, expect, it } from 'vitest';
import { COVERED_MAX_LUMA, COVERED_SPREAD, OBSTRUCTED_LUMA, looksObstructed, lumaStats } from './lens.ts';

/** A 32x24 RGBA frame built from a per-pixel colour function, like the probe in camera.ts. */
function frame(colour: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(32 * 24 * 4);
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 32; x++) {
      const [r, g, b] = colour(x, y);
      data.set([r, g, b, 255], (y * 32 + x) * 4);
    }
  }
  return data;
}
/** Small fixed "sensor noise" of up to 2 levels, repeatable from x and y. */
const noise = (x: number, y: number): number => ((x * 7 + y * 13) % 5) - 2;

describe('SS2 covered-lens check (FR-05)', () => {
  it('lumaStats: mean and spread of two known pixels, alpha ignored', () => {
    const s = lumaStats(new Uint8ClampedArray([0, 0, 0, 0, 255, 255, 255, 9]));
    expect(s.meanLuma).toBeCloseTo(127.5, 5);
    expect(s.lumaSpread).toBeCloseTo(127.5, 5);
  });

  it('lumaStats: an empty buffer reads as dark, so it can never pass as a clear view', () => {
    expect(looksObstructed(lumaStats(new Uint8ClampedArray(0)))).toBe(true);
  });

  it('FR-05: a lens covered in the dark (almost black) is obstructed', () => {
    const s = lumaStats(frame((x, y) => [8 + noise(x, y), 6, 6]));
    expect(s.meanLuma).toBeLessThan(OBSTRUCTED_LUMA);
    expect(looksObstructed(s)).toBe(true);
  });

  it('FR-05: a finger with light through it (even reddish frame, mean above 20) is obstructed', () => {
    const s = lumaStats(frame((x, y) => [150 + noise(x, y), 40 + noise(y, x), 35]));
    expect(s.meanLuma).toBeGreaterThan(OBSTRUCTED_LUMA);
    expect(s.lumaSpread).toBeLessThan(COVERED_SPREAD);
    expect(looksObstructed(s)).toBe(true);
  });

  it('a normal view with detail (light background, darker face-sized area) is not obstructed', () => {
    const s = lumaStats(frame((x, y) => {
      const face = (x - 16) ** 2 / 36 + (y - 11) ** 2 / 64 < 1;
      const v = face ? 90 + ((x + y) % 3) * 20 : 170 - y * 2;
      return [v, v, v];
    }));
    expect(s.lumaSpread).toBeGreaterThan(COVERED_SPREAD);
    expect(looksObstructed(s)).toBe(false);
  });

  it('a dim room with detail is not obstructed: only flat frames count, not dark-ish ones', () => {
    const s = lumaStats(frame((x, y) => { const v = 25 + ((x * 3 + y * 5) % 40); return [v, v, v]; }));
    expect(s.meanLuma).toBeLessThan(COVERED_MAX_LUMA);
    expect(looksObstructed(s)).toBe(false);
  });

  it('a bright blank wall is flat but not covered: it stays ok and the engine sees no face', () => {
    const s = lumaStats(frame((x, y) => [210 + noise(x, y), 208, 205]));
    expect(s.lumaSpread).toBeLessThan(COVERED_SPREAD);
    expect(s.meanLuma).toBeGreaterThan(COVERED_MAX_LUMA);
    expect(looksObstructed(s)).toBe(false);
  });
});
