import type { AssessmentRequest, Assessor, SituationalAssessment } from './assessment.ts';

/** Builds an assessment with n confident faces. Faces are laid out left to right. */
export function assessmentWithFaces(
  n: number,
  overrides: Partial<SituationalAssessment> = {},
): SituationalAssessment {
  const faces = Array.from({ length: n }, (_, i) => ({
    score: 0.9,
    box: { x: (i + 0.5) / (n + 1) - 0.1, y: 0.3, w: 0.2, h: 0.3 },
  }));
  return {
    at: Date.now(),
    camera: { status: 'ok', faces, frame: { width: 640, height: 480 }, inferenceMs: 12 },
    ...overrides,
  };
}

/** SS2 stand-in: plays a script of assessments, then repeats the last one. Never touches a camera. */
export class ScriptedAssessor implements Assessor {
  stopped = false;
  private index = 0;
  private readonly script: SituationalAssessment[];
  constructor(script: SituationalAssessment[]) {
    if (script.length === 0) throw new Error('ScriptedAssessor needs at least one assessment');
    this.script = script;
  }
  assess(_req: AssessmentRequest): Promise<SituationalAssessment> {
    const item = this.script[Math.min(this.index, this.script.length - 1)] as SituationalAssessment;
    this.index += 1;
    return Promise.resolve(item);
  }
  stop(): Promise<void> {
    this.stopped = true;
    return Promise.resolve();
  }
}
