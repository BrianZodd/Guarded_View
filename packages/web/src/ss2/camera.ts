import { acquireFrontStream } from './cameraSelect.ts';
import { lumaStats, type LensStats } from './lens.ts';

export interface CameraHandle {
  stream: MediaStream;
  video: HTMLVideoElement;
  stop(): void;
}

/**
 * FR-04, FR-06: front camera only; the getUserMedia call is the platform consent prompt.
 * acquireFrontStream falls back to another front camera when the default one is busy (open item 9).
 */
export async function openFrontCamera(video: HTMLVideoElement): Promise<CameraHandle> {
  const stream = await acquireFrontStream(navigator.mediaDevices);
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  return { stream, video, stop: () => stream.getTracks().forEach((t) => t.stop()) };
}

/**
 * FR-05: luma statistics of a 32x24 downsample of the live video, for `looksObstructed` (lens.ts).
 * The canvas is reused and cleared; no pixels are kept (NFR-24).
 */
const probe = document.createElement('canvas');
probe.width = 32;
probe.height = 24;
export function lensStats(video: HTMLVideoElement): LensStats {
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { meanLuma: 255, lumaSpread: 255 };
  ctx.drawImage(video, 0, 0, 32, 24);
  const { data } = ctx.getImageData(0, 0, 32, 24);
  const stats = lumaStats(data);
  ctx.clearRect(0, 0, 32, 24);
  return stats;
}
