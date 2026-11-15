import type { LocationStatus } from './assessment.ts';
import type { SaSummary } from './protocol.ts';

/**
 * What may travel with a permit request (patent 728, invariant 4), checked the same way by the server,
 * the in-memory fake and the sender's client, so none of them can accept more than another.
 */

/**
 * Largest frame, decoded. The assessor makes it 160 px wide at JPEG quality 0.5, a few kilobytes;
 * 32 KiB leaves room for any scene and still cannot carry a full photo.
 */
export const MAX_FRAME_BYTES = 32 * 1024;

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const LOCATION_STATUSES: readonly LocationStatus[] = ['ok', 'denied', 'unavailable', 'unsupported'];
// The detector never returns more faces than a frame can hold; a larger count is a forged summary.
const MAX_FACES = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((k) => keys.includes(k));
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/** A frame as the protocol carries it: base64url of a JPEG (it starts FF D8 FF) no larger than MAX_FRAME_BYTES. */
export function isFrameJpeg(value: unknown): value is string {
  if (typeof value !== 'string' || !BASE64URL.test(value) || value.length % 4 === 1) return false;
  // "_9j_" is FF D8 FF in base64url: the start of every JPEG.
  if (!value.startsWith('_9j_')) return false;
  return Math.floor((value.length * 3) / 4) <= MAX_FRAME_BYTES;
}

/** The summary as a fresh, validated object, or null when any field is missing, extra or out of range. */
export function parseSaSummary(value: unknown): SaSummary | null {
  if (!isRecord(value) || !onlyKeys(value, ['at', 'faceCount', 'topScore', 'location', 'displayExtended'])) return null;
  const { at, faceCount, topScore, location, displayExtended } = value;
  if (!Number.isSafeInteger(at) || (at as number) < 0) return null;
  if (!Number.isInteger(faceCount) || !inRange(faceCount, 0, MAX_FACES)) return null;
  if (topScore !== null && !inRange(topScore, 0, 1)) return null;
  const out: SaSummary = { at: at as number, faceCount: faceCount as number, topScore: topScore as number | null };

  if (location !== undefined) {
    if (!isRecord(location) || !onlyKeys(location, ['status', 'lat', 'lon', 'accuracyM'])) return null;
    const { status, lat, lon, accuracyM } = location;
    if (!LOCATION_STATUSES.includes(status as LocationStatus)) return null;
    if (lat !== undefined && !inRange(lat, -90, 90)) return null;
    if (lon !== undefined && !inRange(lon, -180, 180)) return null;
    if (accuracyM !== undefined && !inRange(accuracyM, 0, 1e7)) return null;
    out.location = {
      status: status as LocationStatus,
      ...(lat !== undefined ? { lat: lat as number } : {}),
      ...(lon !== undefined ? { lon: lon as number } : {}),
      ...(accuracyM !== undefined ? { accuracyM: accuracyM as number } : {}),
    };
  }
  if (displayExtended !== undefined) {
    if (typeof displayExtended !== 'boolean') return null;
    out.displayExtended = displayExtended;
  }
  return out;
}
