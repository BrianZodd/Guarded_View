import type { SaSummary } from '@guarded-view/core';

/**
 * The sender's reading of a permit request's situation summary (patent 730, FR-25), in plain words
 * (NFR-19). Only what the summary holds is described; nothing is guessed from what it leaves out.
 */
export function describeSituation(summary: SaSummary): string[] {
  const lines = [
    summary.faceCount === 0
      ? 'No face was in view of their camera.'
      : summary.faceCount === 1 ? '1 face was in view of their camera.' : `${summary.faceCount} faces were in view of their camera.`,
  ];
  const where = summary.location;
  if (where) {
    if (where.status === 'ok' && where.lat !== undefined && where.lon !== undefined) {
      const near = where.accuracyM === undefined ? '' : `, give or take ${Math.round(where.accuracyM)} m`;
      lines.push(`Their device put them at ${where.lat.toFixed(5)}, ${where.lon.toFixed(5)}${near}.`);
    } else if (where.status === 'denied') {
      lines.push('They did not allow their location, so it could not be checked.');
    } else if (where.status === 'unsupported') {
      lines.push('Their device cannot report a location.');
    } else {
      lines.push('Their location could not be determined.');
    }
  }
  if (summary.displayExtended !== undefined) {
    lines.push(summary.displayExtended ? 'More than one screen is connected to their device.' : 'Only one screen is connected to their device.');
  }
  return lines;
}

/** `src` for an `<img>` from a frame as the protocol carries it (base64url of a JPEG). */
export function frameSrc(frameJpeg: string): string {
  const base64 = frameJpeg.replaceAll('-', '+').replaceAll('_', '/');
  return `data:image/jpeg;base64,${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`;
}
