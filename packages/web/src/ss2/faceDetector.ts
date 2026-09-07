import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import type { FaceObservation } from '@guarded-view/core';

let detector: FaceDetector | null = null;

/** Loads WASM and the BlazeFace short-range model from this origin (no internet, NFR-23 posture). */
export async function getFaceDetector(): Promise<FaceDetector> {
  if (detector) return detector;
  const vision = await FilesetResolver.forVisionTasks('/models/wasm');
  const make = (delegate: 'GPU' | 'CPU') =>
    FaceDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: '/models/blaze_face_short_range.tflite', delegate },
      runningMode: 'VIDEO',
      // Deliberately low: the engine applies faceScoreThreshold itself, so the record shows weak faces too.
      minDetectionConfidence: 0.3,
    });
  try {
    detector = await make('GPU');
  } catch {
    detector = await make('CPU');
  }
  return detector;
}

export function detectFaces(det: FaceDetector, video: HTMLVideoElement, nowMs: number): FaceObservation[] {
  const w = video.videoWidth || 1;
  const h = video.videoHeight || 1;
  return det.detectForVideo(video, nowMs).detections.map((d) => ({
    score: d.categories[0]?.score ?? 0,
    box: {
      x: (d.boundingBox?.originX ?? 0) / w,
      y: (d.boundingBox?.originY ?? 0) / h,
      w: (d.boundingBox?.width ?? 0) / w,
      h: (d.boundingBox?.height ?? 0) / h,
    },
  }));
}
