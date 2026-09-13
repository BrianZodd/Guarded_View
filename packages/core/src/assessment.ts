/**
 * IAssess: what SS2 (Situational Assessment) hands to SS3 (Access Decision) once per tick.
 * This is the trust boundary of the system. SS2 sees the camera and never sees content; SS3
 * sees this structure and never sees a frame. The only field that may carry raw sensor data is
 * `frameJpeg`, and it is populated only when RECORD_SA is in the restriction set AND the recipient
 * consented at open time (NFR-23, NFR-24, patent restriction (9)).
 */

export type CameraStatus =
  | 'ok' // a fresh frame was analysed
  | 'denied' // permission refused (FR-06)
  | 'absent' // no front camera on this device (SRS 2.5)
  | 'obstructed' // frames arrive but are uniformly dark or blank (FR-05)
  | 'stale'; // no new frame within the tick budget (NFR-09)

export interface FaceObservation {
  /** Detector confidence 0..1 for this face. */
  score: number;
  /** Bounding box normalised to the frame, 0..1. */
  box: { x: number; y: number; w: number; h: number };
}

export interface CameraAssessment {
  status: CameraStatus;
  /** Every face the detector returned, unfiltered. The engine applies the score threshold. */
  faces: FaceObservation[];
  /** Frame dimensions the detector ran on, for the record. */
  frame: { width: number; height: number };
  /** Wall-clock milliseconds the detector pass took (NFR-01 instrumentation). */
  inferenceMs: number;
}

export type LocationStatus = 'ok' | 'denied' | 'unavailable' | 'unsupported';

export interface LocationAssessment {
  status: LocationStatus;
  lat?: number;
  lon?: number;
  /** 95% horizontal accuracy radius in metres, as reported by the platform. */
  accuracyM?: number;
}

export type DisplayStatus = 'ok' | 'unsupported' | 'denied';

export interface ScreenObservation {
  /** True when the platform reports this screen as the device's built-in panel. */
  isInternal: boolean;
}

export interface DisplayAssessment {
  status: DisplayStatus;
  /** `screen.isExtended`: true when the desktop spans more than one screen. Needs no permission. */
  isExtended?: boolean;
  /** Every screen from Window Management `getScreenDetails()`. Absent when not granted or unsupported. */
  screens?: ScreenObservation[];
}

export type ObjectStatus = 'ok' | 'unavailable';

export interface ObjectDetection {
  /** Detector category name, e.g. "cell phone" (COCO labels, EfficientDet-Lite0). */
  label: string;
  /** Detector confidence 0..1. */
  score: number;
}

/** Patent (7), claim 9: objects seen by the camera. Labels and scores only, never boxes or pixels. */
export interface ObjectAssessment {
  status: ObjectStatus;
  /** Every detection, unfiltered. The engine applies the label set and the score threshold. */
  detections: ObjectDetection[];
}

export interface SituationalAssessment {
  /** Epoch milliseconds when the assessment completed. */
  at: number;
  camera: CameraAssessment;
  /** Present only when the restriction set contains ALLOWED_LOCATION. */
  location?: LocationAssessment;
  /** Present only when the restriction set contains NO_EXT_DISPLAY. */
  display?: DisplayAssessment;
  /** Present only when the restriction set contains NO_EXT_RECORDING. */
  objects?: ObjectAssessment;
  /** Present only when RECORD_SA is set and the recipient consented. Low-resolution JPEG bytes. */
  frameJpeg?: Uint8Array;
}

/** What the assessor needs to know before a tick. It receives no content and no keys. */
export interface AssessmentRequest {
  needLocation: boolean;
  needDisplay: boolean;
  /** True when NO_EXT_RECORDING is set: run object detection on the same frame (claim 9). */
  needObjects: boolean;
  /** True only when RECORD_SA is set and consent was given this session. */
  keepFrame: boolean;
}

/** The SS2 contract. One implementation per platform plus a fake for tests and the M3 demo. */
export interface Assessor {
  assess(req: AssessmentRequest): Promise<SituationalAssessment>;
  /** Release the camera and any other sensor. Idempotent. */
  stop(): Promise<void>;
}
