import type {
  AssessmentRequest,
  Assessor,
  CameraAssessment,
  ObjectAssessment,
  SituationalAssessment,
} from '@guarded-view/core';
import { lensStats, openFrontCamera, type CameraHandle } from './camera.ts';
import { looksObstructed } from './lens.ts';
import { detectFaces, getFaceDetector } from './faceDetector.ts';
import { assessLocation } from './location.ts';
import { assessDisplay } from './display.ts';
import { assessObjects } from './objectDetector.ts';

const STALE_MS = 2500;

/**
 * One pass per tick: acquire → analyse → discard (NFR-24). The only module in the app that touches
 * the camera. It imports nothing from ss1/ or ss3/ and has no way to receive content (NFR-13).
 */
export class BrowserAssessor implements Assessor {
  private cam: CameraHandle | null = null;
  private cameraError: 'denied' | 'absent' | null = null;
  private lastFrameTime = 0;
  private readonly video: HTMLVideoElement;
  constructor(video: HTMLVideoElement) {
    this.video = video;
  }

  async start(): Promise<void> {
    try {
      this.cam = await openFrontCamera(this.video);
      this.video.requestVideoFrameCallback?.(this.onFrame);
    } catch (e) {
      const name = e instanceof Error ? e.name : '';
      this.cameraError = name === 'NotAllowedError' ? 'denied' : 'absent';
    }
  }

  private onFrame = (): void => {
    this.lastFrameTime = performance.now();
    this.video.requestVideoFrameCallback?.(this.onFrame);
  };

  async assess(req: AssessmentRequest): Promise<SituationalAssessment> {
    const t0 = performance.now();
    const camera = await this.assessCamera(t0);
    const out: SituationalAssessment = { at: Date.now(), camera };
    if (req.needLocation) out.location = await assessLocation();
    if (req.needDisplay) out.display = await assessDisplay();
    if (req.needObjects) {
      out.objects = await this.assessObjectsOn(camera);
      // NFR-01 covers the whole tick, so the object pass counts toward inferenceMs.
      if (camera.status === 'ok') camera.inferenceMs = Math.round(performance.now() - t0);
    }
    if (req.keepFrame && camera.status === 'ok') out.frameJpeg = await this.snapshotJpeg();
    return out;
  }

  private async assessCamera(t0: number): Promise<CameraAssessment> {
    const base = {
      faces: [],
      frame: { width: this.video.videoWidth, height: this.video.videoHeight },
      inferenceMs: 0,
    };
    if (this.cameraError) return { ...base, status: this.cameraError };
    if (!this.cam) return { ...base, status: 'absent' };
    if (this.lastFrameTime && performance.now() - this.lastFrameTime > STALE_MS) {
      return { ...base, status: 'stale' };
    }
    // FR-05: dark, or flat with light through a finger; no face detection on a covered lens.
    if (looksObstructed(lensStats(this.video))) return { ...base, status: 'obstructed' };
    const det = await getFaceDetector();
    const faces = detectFaces(det, this.video, performance.now());
    return { ...base, status: 'ok', faces, inferenceMs: Math.round(performance.now() - t0) };
  }

  /** No frame analysed, or the detector failed: report "no check" so the engine yields UNKNOWN (NFR-21). */
  private async assessObjectsOn(camera: CameraAssessment): Promise<ObjectAssessment> {
    if (camera.status !== 'ok') return { status: 'unavailable', detections: [] };
    try {
      return await assessObjects(this.video, performance.now());
    } catch {
      return { status: 'unavailable', detections: [] };
    }
  }

  /** Only reached under RECORD_SA with consent. 160 px wide, quality 0.5: enough to see how many people. */
  private async snapshotJpeg(): Promise<Uint8Array> {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = Math.round((160 * this.video.videoHeight) / Math.max(1, this.video.videoWidth));
    c.getContext('2d')?.drawImage(this.video, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.5));
    c.width = 0;
    c.height = 0;
    return new Uint8Array(await (blob ?? new Blob()).arrayBuffer());
  }

  async stop(): Promise<void> {
    this.cam?.stop();
    this.cam = null;
  }
}

export async function createBrowserAssessor(video: HTMLVideoElement): Promise<BrowserAssessor> {
  const a = new BrowserAssessor(video);
  await a.start();
  return a;
}
