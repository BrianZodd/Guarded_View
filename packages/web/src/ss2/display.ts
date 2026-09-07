import type { DisplayAssessment } from '@guarded-view/core';

/** Patent (8), claim 10. `screen.isExtended` needs no permission; absent on Android Chrome (Stage R q3). */
export function assessDisplay(): DisplayAssessment {
  const s = screen as Screen & { isExtended?: boolean };
  if (typeof s.isExtended !== 'boolean') return { status: 'unsupported' };
  return { status: 'ok', isExtended: s.isExtended };
}
