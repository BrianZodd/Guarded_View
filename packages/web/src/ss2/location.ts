import type { LocationAssessment } from '@guarded-view/core';

/**
 * The browser's own `timeout` does not run while a permission prompt is open, so a prompt left alone
 * would never answer. This bound counts that time too; past it the check is "cannot determine" (NFR-21).
 */
export const LOCATION_BOUND_MS = 6000;

export function assessLocation(): Promise<LocationAssessment> {
  if (!('geolocation' in navigator)) return Promise.resolve({ status: 'unsupported' });
  return new Promise((resolve) => {
    const giveUp = setTimeout(() => resolve({ status: 'unavailable' }), LOCATION_BOUND_MS);
    const done = (result: LocationAssessment): void => {
      clearTimeout(giveUp);
      resolve(result);
    };
    navigator.geolocation.getCurrentPosition(
      (p) =>
        done({
          status: 'ok',
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          accuracyM: p.coords.accuracy,
        }),
      (e) => done({ status: e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable' }),
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 10000 },
    );
  });
}
