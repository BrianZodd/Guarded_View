import { acquireFrontStream } from './cameraSelect.ts';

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
 * FR-05: a covered lens produces frames that are uniformly dark. Mean luma of a 32x24 downsample
 * under OBSTRUCTED_LUMA means "obstructed". The canvas is reused and cleared; no pixels are kept.
 */
const probe = document.createElement('canvas');
probe.width = 32;
probe.height = 24;
export function meanLuma(video: HTMLVideoElement): number {
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 255;
  ctx.drawImage(video, 0, 0, 32, 24);
  const { data } = ctx.getImageData(0, 0, 32, 24);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
  }
  ctx.clearRect(0, 0, 32, 24);
  return sum / (data.length / 4);
}
