import { describe, expect, it } from 'vitest';
import { MAX_FRAME_BYTES, isFrameJpeg, parseSaSummary } from './saWire.ts';
import { toBase64Url } from './crypto.ts';

/* Patent 728, invariant 4, NFR-23: what may travel with a permit request, checked field by field. */

const SUMMARY = { at: 1_700_000_000_000, faceCount: 2, topScore: 0.93 };

/** A frame of `bytes` bytes that starts like a JPEG (FF D8 FF). */
const jpeg = (bytes: number): string => toBase64Url(Uint8Array.from({ length: bytes }, (_, i) => (i === 0 ? 0xff : i === 1 ? 0xd8 : i === 2 ? 0xff : i % 251)));

describe('parseSaSummary', () => {
  it('NFR-23: the structured summary of a refusal is accepted as given', () => {
    expect(parseSaSummary(SUMMARY)).toEqual(SUMMARY);
    expect(parseSaSummary({ ...SUMMARY, topScore: null, faceCount: 0 })).toEqual({ ...SUMMARY, topScore: null, faceCount: 0 });
    const full = {
      ...SUMMARY, displayExtended: false,
      location: { status: 'ok', lat: 26.37, lon: -80.1, accuracyM: 12 },
    };
    expect(parseSaSummary(full)).toEqual(full);
    expect(parseSaSummary({ ...SUMMARY, location: { status: 'denied' } })).toEqual({ ...SUMMARY, location: { status: 'denied' } });
  });

  it.each([
    ['a missing field', { at: 1, faceCount: 1 }],
    ['an extra field', { ...SUMMARY, boxes: [] }],
    ['a frame hidden in the summary', { ...SUMMARY, frameJpeg: jpeg(10) }],
    ['a negative time', { ...SUMMARY, at: -1 }],
    ['a fractional face count', { ...SUMMARY, faceCount: 1.5 }],
    ['an absurd face count', { ...SUMMARY, faceCount: 1000 }],
    ['a score above 1', { ...SUMMARY, topScore: 1.2 }],
    ['a NaN score', { ...SUMMARY, topScore: Number.NaN }],
    ['a location with an extra field', { ...SUMMARY, location: { status: 'ok', lat: 1, lon: 1, accuracyM: 1, speed: 3 } }],
    ['a location status that does not exist', { ...SUMMARY, location: { status: 'nearby' } }],
    ['a latitude off the globe', { ...SUMMARY, location: { status: 'ok', lat: 91, lon: 0, accuracyM: 1 } }],
    ['a negative accuracy', { ...SUMMARY, location: { status: 'ok', lat: 1, lon: 1, accuracyM: -5 } }],
    ['a display flag that is not a boolean', { ...SUMMARY, displayExtended: 'yes' }],
    ['a string', 'summary'],
    ['an array', []],
    ['null', null],
  ])('refuses %s', (_name, value) => {
    expect(parseSaSummary(value)).toBeNull();
  });
});

describe('isFrameJpeg: the one frame a permit request may carry (invariant 4)', () => {
  it('accepts a small JPEG and refuses everything else', () => {
    expect(isFrameJpeg(jpeg(4000))).toBe(true);
    expect(isFrameJpeg('')).toBe(false);
    expect(isFrameJpeg('sensitive')).toBe(false);
    expect(isFrameJpeg(toBase64Url(new Uint8Array([1, 2, 3, 4, 5, 6])))).toBe(false);
    expect(isFrameJpeg(`${jpeg(100)}+/=`)).toBe(false);
    expect(isFrameJpeg(42)).toBe(false);
    expect(isFrameJpeg(null)).toBe(false);
  });

  it('is capped: 32 KiB of JPEG passes, one byte more does not', () => {
    expect(MAX_FRAME_BYTES).toBe(32 * 1024);
    expect(isFrameJpeg(jpeg(MAX_FRAME_BYTES))).toBe(true);
    expect(isFrameJpeg(jpeg(MAX_FRAME_BYTES + 1))).toBe(false);
  });
});
