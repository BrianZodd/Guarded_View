import { parseRestrictionSet, type RestrictionSet } from '@guarded-view/core';
import { DEFAULT_RADIUS_M, emptyDraft, type RestrictionDraft } from './restrictionForm.ts';

/**
 * FR-13: ready-made and saved restriction sets, so a sender who sends the same kind of thing again
 * picks one chip instead of setting every switch (and NFR-18 stays within four steps).
 */

/** A built-in preset rewrites the form; it may use the chosen recipients and a location already captured. */
export interface BuiltInPreset {
  name: string;
  apply(current: RestrictionDraft, recipients: string[]): RestrictionDraft;
}

/** "Only them, alone" from BLUEPRINT.md Stage 6: one person in front of the screen, and it must be a recipient. */
function onlyThemAlone(current: RestrictionDraft, recipients: string[]): RestrictionDraft {
  // Start from a blank form but keep any location the sender already captured.
  const draft = { ...emptyDraft(), location: current.location, radiusM: current.radiusM };
  draft.on.NUM_VIEWERS = true;
  draft.numViewers = 1;
  draft.on.ALLOW_PEOPLE = true;
  draft.allowPeople = [...recipients];
  return draft;
}

export const BUILT_IN_PRESETS: readonly BuiltInPreset[] = [
  { name: 'Only them, alone', apply: onlyThemAlone },
  {
    // "Private, here" = "Only them, alone" plus ALLOWED_LOCATION at 100 m around the sender's location.
    name: 'Private, here',
    apply(current, recipients) {
      const draft = onlyThemAlone(current, recipients);
      draft.on.ALLOWED_LOCATION = true;
      draft.radiusM = DEFAULT_RADIUS_M;
      return draft;
    },
  },
];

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
