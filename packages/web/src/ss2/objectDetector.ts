import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import type { ObjectAssessment, ObjectDetection } from '@guarded-view/core';

let detector: ObjectDetector | null = null;

/** Loads WASM and EfficientDet-Lite0 (COCO) from this origin (no internet, NFR-23 posture). */
export async function getObjectDetector(): Promise<ObjectDetector> {
  if (detector) return detector;
  const vision = await FilesetResolver.forVisionTasks('/models/wasm');
  // CPU only: on a Galaxy S23 the GPU delegate loaded without error and then returned no detections on
  // every frame, which reads as "checked, no phone" and fails open. One pass every 2 s is cheap on the CPU.
  detector = await ObjectDetector.createFromOptions(vision, {
    baseOptions: { modelAssetPath: '/models/efficientdet_lite0.tflite', delegate: 'CPU' },
    runningMode: 'VIDEO',
    // Deliberately low: the engine applies objectScoreThreshold and the label set itself.
    scoreThreshold: 0.25,
    maxResults: 10,
  });
  return detector;
}

/** Frames examined per check. One frame every 2 s misses a phone caught mid-motion or at a bad angle. */
export const FRAMES_PER_CHECK = 3;
const FRAME_WAIT_MS = 120;

/** Resolves on the next decoded video frame, or after FRAME_WAIT_MS when frames are not arriving. */
function nextFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FRAME_WAIT_MS);
    video.requestVideoFrameCallback?.(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Highest score per label across samples, so a phone seen on any one frame counts. */
function strongestPerLabel(samples: ObjectDetection[][]): ObjectDetection[] {
  const best = new Map<string, number>();
  for (const d of samples.flat()) best.set(d.label, Math.max(best.get(d.label) ?? 0, d.score));
  return [...best].map(([label, score]) => ({ label, score }));
}

/** Test seam: forget the loaded detector so the next call loads again. */
export function resetObjectDetector(): void {
  detector = null;
}

/** Labels and scores only. Boxes and pixels never leave this function (NFR-24). */
export function detectObjects(det: ObjectDetector, video: HTMLVideoElement, nowMs: number): ObjectDetection[] {
  return det
    .detectForVideo(video, nowMs)
    .detections.flatMap((d) => d.categories.map((c) => ({ label: c.categoryName, score: c.score })));
}

/**
 * Fail closed (NFR-21, invariant 8): any load or inference failure is `unavailable`, which the engine
 * turns into UNKNOWN. An empty `ok` list is returned only when a detection pass actually ran.
 */
export async function assessObjects(
  video: HTMLVideoElement,
  nowMs: number,
  frames: number = FRAMES_PER_CHECK,
): Promise<ObjectAssessment> {
  try {
    const det = await getObjectDetector();
    const samples: ObjectDetection[][] = [];
    let ts = nowMs;
    for (let i = 0; i < frames; i++) {
      if (i > 0) {
        await nextFrame(video);
        // VIDEO mode rejects a timestamp that does not increase.
        ts = Math.max(ts + 1, performance.now());
      }
      samples.push(detectObjects(det, video, ts));
    }
    return { status: 'ok', detections: strongestPerLabel(samples) };
  } catch {
    return { status: 'unavailable', detections: [] };
  }
}
