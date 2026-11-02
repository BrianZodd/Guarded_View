import { describe, expect, it } from 'vitest';
import { acquireFrontStream, isBusyCamera, type MediaDevicesLike } from './cameraSelect.ts';

// Open item 9 (ROADMAP): the default camera can be a virtual device that fails with
// NotReadableError while the real webcam is free. No real camera is used here.

const named = (name: string): Error => Object.assign(new Error(name), { name });

class FakeStream {
  stopped = false;
  constructor(readonly id: string, private readonly facing?: string) {}
  getTracks() { return [{ stop: () => { this.stopped = true; } }]; }
  getVideoTracks() { return [{ getSettings: () => (this.facing ? { facingMode: this.facing } : {}) }]; }
}

const input = (deviceId: string, label = ''): MediaDeviceInfo =>
  ({ kind: 'videoinput', deviceId, label, groupId: '', toJSON: () => ({}) }) as MediaDeviceInfo;

/** `byDevice` maps a deviceId (or 'default' for the facingMode request) to a stream or an error. */
function fakeMedia(byDevice: Record<string, FakeStream | Error>, devices: MediaDeviceInfo[]) {
  const calls: string[] = [];
  const media: MediaDevicesLike = {
    async getUserMedia(c) {
      const v = c.video as { deviceId?: { exact: string }; facingMode?: string };
      const key = v.deviceId?.exact ?? 'default';
      calls.push(key);
      const r = byDevice[key];
      if (!r) throw named('NotFoundError');
      if (r instanceof Error) throw r;
      return r as unknown as MediaStream;
    },
    async enumerateDevices() { return devices; },
  };
  return { media, calls };
}

describe('acquireFrontStream (FR-04, FR-05, FR-06, open item 9)', () => {
  it('FR-04: uses the default front camera when it opens, without listing devices', async () => {
    const ok = new FakeStream('default');
    const { media, calls } = fakeMedia({ default: ok }, []);
    expect(await acquireFrontStream(media)).toBe(ok);
    expect(calls).toEqual(['default']);
  });

  it('open item 9: a busy virtual default camera falls back to the real webcam by deviceId', async () => {
    const webcam = new FakeStream('cam');
    const { media, calls } = fakeMedia(
      { default: named('NotReadableError'), share: named('NotReadableError'), cam: webcam },
      [input('share', 'Camera Share'), input('cam', 'Integrated Webcam')],
    );
    expect(await acquireFrontStream(media)).toBe(webcam);
    expect(calls).toEqual(['default', 'share', 'cam']);
  });

  it('FR-06: refused consent is thrown at once and never retried on another camera', async () => {
    const { media, calls } = fakeMedia({ default: named('NotAllowedError'), cam: new FakeStream('cam') }, [input('cam')]);
    await expect(acquireFrontStream(media)).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(calls).toEqual(['default']);
  });

  it('FR-06: a refusal during the fallback stops the search', async () => {
    const { media, calls } = fakeMedia(
      { default: named('NotReadableError'), a: named('NotAllowedError'), b: new FakeStream('b') },
      [input('a'), input('b')],
    );
    await expect(acquireFrontStream(media)).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(calls).toEqual(['default', 'a']);
  });

  it('FR-04: inputs labelled back, rear or environment are never opened', async () => {
    const front = new FakeStream('front');
    const { media, calls } = fakeMedia(
      { default: named('NotReadableError'), back: new FakeStream('back'), rear: new FakeStream('rear'), front },
      [input('back', 'camera2 0, facing back'), input('rear', 'Rear Camera'), input('front', 'Front Camera')],
    );
    expect(await acquireFrontStream(media)).toBe(front);
    expect(calls).toEqual(['default', 'front']);
  });

  it('FR-04: a stream that reports facingMode environment is stopped and skipped', async () => {
    const unlabelledRear = new FakeStream('x', 'environment');
    const front = new FakeStream('y', 'user');
    const { media } = fakeMedia({ default: named('NotReadableError'), x: unlabelledRear, y: front }, [input('x'), input('y')]);
    expect(await acquireFrontStream(media)).toBe(front);
    expect(unlabelledRear.stopped).toBe(true);
  });

  it('FR-05, FR-21: when no camera opens, the original error is thrown so SS2 still reports absent', async () => {
    const first = named('NotReadableError');
    const { media } = fakeMedia({ default: first, a: named('NotReadableError') }, [input('a'), input('', '')]);
    await expect(acquireFrontStream(media)).rejects.toBe(first);
  });

  it('isBusyCamera recognises only NotReadableError', () => {
    expect(isBusyCamera(named('NotReadableError'))).toBe(true);
    expect(isBusyCamera(named('NotAllowedError'))).toBe(false);
    expect(isBusyCamera(undefined)).toBe(false);
  });
});
