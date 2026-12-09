import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  create: vi.fn(),
  detectForVideo: vi.fn(),
}));

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: vi.fn(async () => ({})) },
  ObjectDetector: { createFromOptions: h.create },
  FaceDetector: { createFromOptions: vi.fn() },
}));

import { FRAMES_PER_CHECK, assessObjects, resetObjectDetector } from './objectDetector.ts';

const video = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement;
const cat = (categoryName: string, score: number) => ({
  categories: [{ categoryName, score }],
  boundingBox: { originX: 1 },
});

beforeEach(() => {
  resetObjectDetector();
  h.create.mockReset();
  h.detectForVideo.mockReset();
  h.create.mockResolvedValue({ detectForVideo: h.detectForVideo });
});

describe('NO_EXT_RECORDING detector (FR-18, patent 7, claim 9)', () => {
  it('FR-18: a cell phone above the threshold appears as label and score only', async () => {
    h.detectForVideo.mockReturnValue({ detections: [cat('cell phone', 0.82), cat('person', 0.9)] });
    const r = await assessObjects(video, 1000);
    expect(r).toEqual({
      status: 'ok',
      detections: [{ label: 'cell phone', score: 0.82 }, { label: 'person', score: 0.9 }],
    });
  });

  it('FR-18: a detector that ran and saw nothing is ok with an empty list', async () => {
    h.detectForVideo.mockReturnValue({ detections: [] });
    expect(await assessObjects(video, 1000)).toEqual({ status: 'ok', detections: [] });
  });

  it('NFR-21: a load failure is unavailable, never an empty ok list', async () => {
    h.create.mockRejectedValue(new Error('model 404'));
    const r = await assessObjects(video, 1000);
    expect(r.status).toBe('unavailable');
    expect(r.detections).toEqual([]);
  });

  it('NFR-21: a throw during inference is unavailable', async () => {
    h.detectForVideo.mockImplementation(() => {
      throw new Error('gpu lost');
    });
    expect((await assessObjects(video, 1000)).status).toBe('unavailable');
  });

  it('FR-18: a phone seen on only one of the frames in a check still counts, at its best score', async () => {
    h.detectForVideo
      .mockReturnValueOnce({ detections: [cat('person', 0.9)] })
      .mockReturnValueOnce({ detections: [cat('cell phone', 0.41), cat('person', 0.7)] })
      .mockReturnValueOnce({ detections: [cat('cell phone', 0.66)] });
    const r = await assessObjects(video, 1000);
    expect(h.detectForVideo).toHaveBeenCalledTimes(FRAMES_PER_CHECK);
    expect(r).toEqual({ status: 'ok', detections: [{ label: 'person', score: 0.9 }, { label: 'cell phone', score: 0.66 }] });
  });

  it('FR-18: frame timestamps strictly increase, as VIDEO mode requires', async () => {
    h.detectForVideo.mockReturnValue({ detections: [] });
    await assessObjects(video, 1e12);
    const ts = h.detectForVideo.mock.calls.map((c) => c[1] as number);
    expect(ts[0]).toBe(1e12);
    for (let i = 1; i < ts.length; i++) expect(ts[i]).toBeGreaterThan(ts[i - 1]!);
  });

  it('NFR-21: a throw on a later frame is unavailable, not a partial ok', async () => {
    h.detectForVideo.mockReturnValueOnce({ detections: [] }).mockImplementationOnce(() => {
      throw new Error('lost');
    });
    expect((await assessObjects(video, 1000)).status).toBe('unavailable');
  });

  it('NFR-21: loads on the CPU delegate only, since a GPU delegate can load and then see nothing', async () => {
    h.detectForVideo.mockReturnValue({ detections: [] });
    expect((await assessObjects(video, 1000)).status).toBe('ok');
    expect(h.create.mock.calls.map((c) => c[1].baseOptions.delegate)).toEqual(['CPU']);
  });
});
