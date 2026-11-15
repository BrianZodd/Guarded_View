import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCATION_BOUND_MS, assessLocation } from './location.ts';

/* NFR-09, NFR-21: a location check that never answers (a permission prompt left open) is "cannot determine", not a wait without end. */

type Success = (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void;
type Failure = (e: { code: number; PERMISSION_DENIED: number }) => void;

function useGeolocation(getCurrentPosition: (ok: Success, fail: Failure) => void): void {
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  delete (navigator as unknown as Record<string, unknown>).geolocation;
});

describe('assessLocation', () => {
  it('reports a fix with its accuracy radius', async () => {
    useGeolocation((ok) => ok({ coords: { latitude: 26.37, longitude: -80.1, accuracy: 12 } }));
    expect(await assessLocation()).toEqual({ status: 'ok', lat: 26.37, lon: -80.1, accuracyM: 12 });
  });

  it('reports a refusal as denied and any other failure as unavailable', async () => {
    useGeolocation((_ok, fail) => fail({ code: 1, PERMISSION_DENIED: 1 }));
    expect(await assessLocation()).toEqual({ status: 'denied' });
    useGeolocation((_ok, fail) => fail({ code: 3, PERMISSION_DENIED: 1 }));
    expect(await assessLocation()).toEqual({ status: 'unavailable' });
  });

  it('NFR-09: a request that never settles gives up after the bound, and a late fix is ignored', async () => {
    let late: Success = () => {};
    useGeolocation((ok) => { late = ok; });
    const pending = assessLocation();
    await vi.advanceTimersByTimeAsync(LOCATION_BOUND_MS - 1);
    let settled = false;
    void pending.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ status: 'unavailable' });
    late({ coords: { latitude: 1, longitude: 1, accuracy: 1 } });
  });

  it('no geolocation at all is unsupported', async () => {
    expect(await assessLocation()).toEqual({ status: 'unsupported' });
  });
});
