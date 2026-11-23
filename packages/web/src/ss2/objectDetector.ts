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
    scoreThreshold: 0.3,
    maxResults: 10,
  });
  return detector;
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
export async function assessObjects(video: HTMLVideoElement, nowMs: number): Promise<ObjectAssessment> {
  try {
    return { status: 'ok', detections: detectObjects(await getObjectDetector(), video, nowMs) };
  } catch {
    return { status: 'unavailable', detections: [] };
  }
}
