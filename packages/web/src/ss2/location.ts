import type { LocationAssessment } from '@guarded-view/core';

export function assessLocation(): Promise<LocationAssessment> {
  if (!('geolocation' in navigator)) return Promise.resolve({ status: 'unsupported' });
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          status: 'ok',
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          accuracyM: p.coords.accuracy,
        }),
      (e) => resolve({ status: e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable' }),
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 10000 },
    );
  });
}
