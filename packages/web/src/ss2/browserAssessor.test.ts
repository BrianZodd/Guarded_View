import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ objects: vi.fn(), display: vi.fn(), lens: vi.fn(), faces: vi.fn() }));

vi.mock('./camera.ts', () => ({ lensStats: h.lens, openFrontCamera: vi.fn() }));
vi.mock('./faceDetector.ts', () => ({ getFaceDetector: async () => ({}), detectFaces: h.faces }));
vi.mock('./location.ts', () => ({ assessLocation: async () => ({ status: 'unsupported' }) }));
vi.mock('./display.ts', () => ({ assessDisplay: h.display }));
vi.mock('./objectDetector.ts', () => ({ assessObjects: h.objects }));

import { BrowserAssessor } from './browserAssessor.ts';
import { openFrontCamera } from './camera.ts';

const REQ = { needLocation: false, needDisplay: false, needObjects: true, keepFrame: false };

async function running(): Promise<BrowserAssessor> {
  const video = { videoWidth: 320, videoHeight: 240 } as HTMLVideoElement;
  vi.mocked(openFrontCamera).mockResolvedValue({ stream: {} as MediaStream, video, stop: () => {} });
  const a = new BrowserAssessor(video);
  await a.start();
  return a;
}

beforeEach(() => {
  h.objects.mockReset();
  h.display.mockReset();
  h.lens.mockReset();
  h.lens.mockReturnValue({ meanLuma: 128, lumaSpread: 40 });
  h.faces.mockReset();
  h.faces.mockReturnValue([]);
});

describe('BrowserAssessor objects and display wiring (FR-18, NFR-21)', () => {
  it('FR-18: needObjects puts a detected cell phone into the assessment', async () => {
    h.objects.mockResolvedValue({ status: 'ok', detections: [{ label: 'cell phone', score: 0.7 }] });
    const sa = await (await running()).assess(REQ);
    expect(sa.objects?.detections).toEqual([{ label: 'cell phone', score: 0.7 }]);
  });

  it('objects are absent when not requested, and the detector is not run', async () => {
    const sa = await (await running()).assess({ ...REQ, needObjects: false });
    expect(sa.objects).toBeUndefined();
    expect(h.objects).not.toHaveBeenCalled();
  });

  it('NFR-21: a detector that throws past its own guard is still unavailable', async () => {
    h.objects.mockRejectedValue(new Error('x'));
    const sa = await (await running()).assess(REQ);
    expect(sa.objects).toEqual({ status: 'unavailable', detections: [] });
  });

  it('NFR-21: no usable camera means objects are unavailable, not an empty ok list', async () => {
    const a = new BrowserAssessor({} as HTMLVideoElement);
    const sa = await a.assess(REQ);
    expect(sa.objects?.status).toBe('unavailable');
    expect(h.objects).not.toHaveBeenCalled();
  });

  it('FR-18: needDisplay carries the screens from assessDisplay', async () => {
    h.display.mockResolvedValue({ status: 'ok', isExtended: false, screens: [{ isInternal: true }] });
    const sa = await (await running()).assess({ ...REQ, needObjects: false, needDisplay: true });
    expect(sa.display?.screens).toEqual([{ isInternal: true }]);
  });
});

describe('BrowserAssessor covered lens (FR-05)', () => {
  it('FR-05: a finger over the lens with light through it reports obstructed and runs no face detection', async () => {
    h.lens.mockReturnValue({ meanLuma: 62, lumaSpread: 2.5 });
    const sa = await (await running()).assess({ ...REQ, needObjects: false });
    expect(sa.camera.status).toBe('obstructed');
    expect(h.faces).not.toHaveBeenCalled();
  });

  it('FR-05: a dark lens reports obstructed', async () => {
    h.lens.mockReturnValue({ meanLuma: 9, lumaSpread: 1 });
    const sa = await (await running()).assess({ ...REQ, needObjects: false });
    expect(sa.camera.status).toBe('obstructed');
  });

  it('a clear view with detail runs face detection and reports ok', async () => {
    const sa = await (await running()).assess({ ...REQ, needObjects: false });
    expect(sa.camera.status).toBe('ok');
    expect(h.faces).toHaveBeenCalledTimes(1);
  });

  it('NFR-21: an obstructed camera also makes the object check unavailable', async () => {
    h.lens.mockReturnValue({ meanLuma: 62, lumaSpread: 2.5 });
    const sa = await (await running()).assess(REQ);
    expect(sa.objects).toEqual({ status: 'unavailable', detections: [] });
    expect(h.objects).not.toHaveBeenCalled();
  });
});
