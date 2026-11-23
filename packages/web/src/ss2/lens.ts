/**
 * FR-05: decide from a small downsample whether the lens is covered. Pure functions, no DOM, so they
 * can be tested on synthetic frames; `camera.ts` feeds them the 32x24 probe of the live video.
 *
 * Two ways a covered lens shows up:
 * - dark: almost no light reaches the sensor (mean luma under OBSTRUCTED_LUMA);
 * - flat: a finger or a sticker lets light through, so the frame is not dark, but it is one even
 *   colour with no detail. Seen live on 2026-11-15: a finger kept the mean above 20 and the old
 *   mean-only check reported `ok` with no face instead of `obstructed` (TEST-RECORD.md, FR-05).
 *
 * A flat frame counts as covered only below COVERED_MAX_LUMA, so a bright blank wall stays `ok` and
 * is handled as "no face". Either way the content conceals; the status only changes what the
 * recipient is told. The thresholds are starting values from synthetic frames, not tuned on a phone.
 */
export interface LensStats {
  meanLuma: number;
  /** Standard deviation of luma across the downsample: 0 for a single flat colour. */
  lumaSpread: number;
}

export const OBSTRUCTED_LUMA = 20;
export const COVERED_SPREAD = 6;
export const COVERED_MAX_LUMA = 110;

/** Luma (BT.601) mean and spread of an RGBA buffer, alpha ignored. An empty buffer reads as dark. */
export function lumaStats(rgba: ArrayLike<number>): LensStats {
  const n = Math.floor(rgba.length / 4);
  if (n === 0) return { meanLuma: 0, lumaSpread: 0 };
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n * 4; i += 4) {
    const y = 0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0);
    sum += y;
    sumSq += y * y;
  }
  const mean = sum / n;
  return { meanLuma: mean, lumaSpread: Math.sqrt(Math.max(0, sumSq / n - mean * mean)) };
}

export function looksObstructed(s: LensStats): boolean {
  if (s.meanLuma < OBSTRUCTED_LUMA) return true;
  return s.lumaSpread < COVERED_SPREAD && s.meanLuma < COVERED_MAX_LUMA;
}
