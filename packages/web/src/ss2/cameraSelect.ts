/**
 * Choosing the front camera (FR-04, FR-05, FR-06). Kept apart from camera.ts so it can be tested
 * without a real camera or a canvas.
 *
 * Open item 9: on some laptops `facingMode: 'user'` lands on a virtual device (e.g. "Camera Share")
 * that fails with NotReadableError while the real webcam is free, so SS2 reported `absent`. When the
 * default camera is busy or broken, try each other video input by deviceId instead.
 *
 * - Consent refused (NotAllowedError, or any error that is not a busy device) is thrown at once and
 *   never retried: the browser prompt is the consent mechanism (FR-06).
 * - Only front cameras are used (FR-04): inputs labelled back/rear/environment are skipped, and a
 *   stream whose track reports facingMode 'environment' is stopped and skipped.
 * - If nothing opens, the original error is thrown, so SS2 still reports `absent` and the engine
 *   conceals (FR-05, FR-21).
 */
export interface MediaDevicesLike {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  enumerateDevices(): Promise<MediaDeviceInfo[]>;
}

const VIDEO = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 30 } };
const REAR = /\b(back|rear|environment)\b/i;

/** The device could not be started (in use, driver failure, virtual camera with no source). */
export function isBusyCamera(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'NotReadableError';
}

function stop(stream: MediaStream): void {
  stream.getTracks().forEach((t) => t.stop());
}

export async function acquireFrontStream(media: MediaDevicesLike): Promise<MediaStream> {
  try {
    return await media.getUserMedia({ video: { facingMode: 'user', ...VIDEO }, audio: false });
  } catch (first) {
    if (!isBusyCamera(first)) throw first;
    const inputs = (await media.enumerateDevices()).filter(
      (d) => d.kind === 'videoinput' && d.deviceId !== '' && !REAR.test(d.label),
    );
    for (const input of inputs) {
      let stream: MediaStream;
      try {
        stream = await media.getUserMedia({ video: { deviceId: { exact: input.deviceId }, ...VIDEO }, audio: false });
      } catch (err) {
        if (isBusyCamera(err)) continue;
        throw err;
      }
      if (stream.getVideoTracks()[0]?.getSettings().facingMode === 'environment') {
        stop(stream);
        continue;
      }
      return stream;
    }
    throw first;
  }
}
