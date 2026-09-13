import { describe, expect, it } from 'vitest';
import { ScriptedAssessor, assessmentWithFaces } from './fakes.ts';

describe('ScriptedAssessor (M3 test double for SS2)', () => {
  it('replays assessments in order and repeats the last one (NFR-14 seam)', async () => {
    const a = new ScriptedAssessor([assessmentWithFaces(1), assessmentWithFaces(2)]);
    const req = { needLocation: false, needDisplay: false, needObjects: false, keepFrame: false };
    expect((await a.assess(req)).camera.faces).toHaveLength(1);
    expect((await a.assess(req)).camera.faces).toHaveLength(2);
    expect((await a.assess(req)).camera.faces).toHaveLength(2);
    await a.stop();
    expect(a.stopped).toBe(true);
  });
});
