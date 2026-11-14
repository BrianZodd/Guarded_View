import type { DisplayAssessment } from '@guarded-view/core';

type ScreenDetailsWindow = Window & {
  getScreenDetails?: () => Promise<{ screens: { isInternal: boolean }[] }>;
};

/**
 * Patent (8), claim 10. `screen.isExtended` needs no permission; absent on Android Chrome (Stage R q3).
 * The screen list needs the `window-management` permission and is read only when already granted:
 * a tick never prompts. Anything else leaves `screens` unset, which the engine treats as UNKNOWN.
 * The list is re-read every tick, so a screen plugged in later shows up without event handlers.
 */
export async function assessDisplay(): Promise<DisplayAssessment> {
  const s = screen as Screen & { isExtended?: boolean };
  if (typeof s.isExtended !== 'boolean') return { status: 'unsupported' };
  const base = { isExtended: s.isExtended };
  const w = window as ScreenDetailsWindow;
  if (!w.getScreenDetails) return { status: 'ok', ...base };
  try {
    const perm = await navigator.permissions.query({ name: 'window-management' as PermissionName });
    if (perm.state === 'denied') return { status: 'denied', ...base };
    if (perm.state !== 'granted') return { status: 'ok', ...base };
    const { screens } = await w.getScreenDetails();
    return { status: 'ok', ...base, screens: screens.map((x) => ({ isInternal: x.isInternal })) };
  } catch {
    return { status: 'ok', ...base };
  }
}

/** Must run from a user gesture (the permission prompt). True when the screen list is now readable. */
export async function requestScreenDetails(): Promise<boolean> {
  const w = window as ScreenDetailsWindow;
  if (!w.getScreenDetails) return false;
  try {
    await w.getScreenDetails();
    return true;
  } catch {
    return false;
  }
}
