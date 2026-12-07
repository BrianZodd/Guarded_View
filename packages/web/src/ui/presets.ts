import { parseRestrictionSet, type RestrictionSet } from '@guarded-view/core';

/**
 * FR-13: saved restriction sets, so a sender who sends the same kind of thing again picks one chip
 * instead of setting every switch. The ready-made sets are the security levels in securityLevels.ts.
 */

/** A set the sender saved under a name. Kept on this device only. */
export interface SavedPreset {
  name: string;
  set: RestrictionSet;
}

// localStorage key from BLUEPRINT.md Stage 6. Only restriction sets are stored here, never content.
export const PRESETS_KEY = 'gv.presets';
// Enough for a handful of habits; the oldest is dropped past this.
export const MAX_SAVED_PRESETS = 10;

/**
 * Reads saved presets. Anything unreadable (private window, blocked storage, a hand-edited or
 * corrupt entry) is skipped rather than breaking the compose screen.
 */
export function loadSavedPresets(storage: Storage | undefined = safeLocalStorage()): SavedPreset[] {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(PRESETS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const out: SavedPreset[] = [];
    for (const item of raw) {
      // Each entry must have a name and a set that passes the same validator the recipient uses.
      try {
        const { name, set } = item as { name: unknown; set: unknown };
        if (typeof name === 'string' && name.trim()) out.push({ name, set: parseRestrictionSet(set) });
      } catch {
        // skip this entry only
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Saves (or replaces, by name) a preset and returns the new list. Storage failures are ignored. */
export function savePreset(name: string, set: RestrictionSet, storage: Storage | undefined = safeLocalStorage()): SavedPreset[] {
  const trimmed = name.trim();
  // Same name replaces the old entry; newest goes last; cap the list length.
  const list = [...loadSavedPresets(storage).filter((p) => p.name !== trimmed), { name: trimmed, set }].slice(-MAX_SAVED_PRESETS);
  try {
    storage?.setItem(PRESETS_KEY, JSON.stringify(list));
  } catch {
    // Storage full or blocked: the preset still works for this visit.
  }
  return list;
}

/** `localStorage`, or undefined where touching it throws (some private modes, sandboxed frames). */
function safeLocalStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
