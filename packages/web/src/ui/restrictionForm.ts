import {
  RESTRICTION_TYPES, RestrictionValidationError, hasRestriction, parseRestrictionSet,
  type Restriction, type RestrictionSet, type RestrictionType,
} from '@guarded-view/core';

/**
 * WBS 10.2, the Restriction Builder's logic, kept free of React so it can be tested on its own.
 * The screen edits a `RestrictionDraft` (what the form shows); `buildRestrictionSet` turns it into
 * the `RestrictionSet` that gets bound to the package (FR-11), checked by the same
 * `parseRestrictionSet` the recipient runs, so both ends agree on what was attached.
 */

/** Every type a sender can pick. VIEW_TOGETHER is left out while it is deferred (CLAUDE.md, Restriction status). */
export type AuthorableType = Exclude<RestrictionType, 'VIEW_TOGETHER'>;
export const AUTHORABLE_TYPES: readonly AuthorableType[] = RESTRICTION_TYPES.filter(
  (t): t is AuthorableType => t !== 'VIEW_TOGETHER',
);

/** What the form holds: an on/off switch per type plus the values the switched-on types need. */
export interface RestrictionDraft {
  on: Record<AuthorableType, boolean>;
  numViewers: number;
  maxViewers: number;
  allowPeople: string[];
  denyPeople: string[];
  /** Where ALLOWED_LOCATION is centred; null until the sender taps "Use my location". */
  location: { lat: number; lon: number } | null;
  radiusM: number;
}

// The "Private, here" preset and a fresh form both start at 100 m (BLUEPRINT.md Stage 6, step 3).
export const DEFAULT_RADIUS_M = 100;

/** A blank form: nothing switched on, sensible starting numbers for when something is. */
export function emptyDraft(): RestrictionDraft {
  // Build the all-off switch map from the type list so a new type can never be forgotten here.
  const on = Object.fromEntries(AUTHORABLE_TYPES.map((t) => [t, false])) as Record<AuthorableType, boolean>;
  return { on, numViewers: 1, maxViewers: 2, allowPeople: [], denyPeople: [], location: null, radiusM: DEFAULT_RADIUS_M };
}

/** Problems to show next to a type, plus `set` for problems with the whole selection. */
export type DraftErrors = Partial<Record<AuthorableType | 'set', string>>;

export type BuildResult = { ok: true; set: RestrictionSet } | { ok: false; errors: DraftErrors };

/** The same bounds `parseRestriction` enforces for NUM_VIEWERS and MAX_VIEWERS. */
function isViewerCount(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= 1000;
}

/**
 * FR-11: turns the form into a RestrictionSet, or explains in plain words what is missing.
 * Friendly checks run first so each message sits next to its switch; `parseRestrictionSet` then runs
 * as the final, authoritative check, exactly as the recipient will run it.
 */
export function buildRestrictionSet(draft: RestrictionDraft): BuildResult {
  const errors: DraftErrors = {};
  const restrictions: Restriction[] = [];

  // Walk the types in their fixed order, so the summary always lists them the same way.
  for (const type of AUTHORABLE_TYPES) {
    if (!draft.on[type]) continue;
    switch (type) {
      case 'NUM_VIEWERS':
        if (isViewerCount(draft.numViewers)) restrictions.push({ type, max: draft.numViewers });
        else errors[type] = 'Enter a whole number from 1 to 1000.';
        break;
      case 'MAX_VIEWERS':
        if (isViewerCount(draft.maxViewers)) restrictions.push({ type, max: draft.maxViewers });
        else errors[type] = 'Enter a whole number from 1 to 1000.';
        break;
      case 'ALLOW_PEOPLE':
        if (draft.allowPeople.length > 0) restrictions.push({ type, people: [...draft.allowPeople] });
        else errors[type] = 'Pick at least one person.';
        break;
      case 'DENY_PEOPLE':
        if (draft.denyPeople.length > 0) restrictions.push({ type, people: [...draft.denyPeople] });
        else errors[type] = 'Pick at least one person.';
        break;
      case 'ALLOWED_LOCATION':
        if (!draft.location) errors[type] = 'Tap "Use my location" to set the place.';
        else if (!(draft.radiusM >= 1 && draft.radiusM <= 100_000)) errors[type] = 'Enter a distance from 1 to 100000 metres.';
        else restrictions.push({ type, lat: draft.location.lat, lon: draft.location.lon, radiusM: draft.radiusM });
        break;
      case 'NO_EXT_RECORDING':
        restrictions.push({ type });
        break;
      case 'NO_EXT_DISPLAY':
        restrictions.push({ type });
        break;
      case 'RECORD_SA':
        restrictions.push({ type });
        break;
    }
  }

  // Content with no restriction at all is not protected, and the recipient's validator would refuse it.
  if (restrictions.length === 0 && Object.keys(errors).length === 0) errors.set = 'Pick at least one restriction.';
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  // Final check with the shared validator; it also sorts and de-duplicates people lists.
  try {
    return { ok: true, set: parseRestrictionSet({ version: 1, restrictions }) };
  } catch (err) {
    const message = err instanceof RestrictionValidationError ? err.message : 'These restrictions are not valid.';
    return { ok: false, errors: { set: message } };
  }
}

/**
 * Loads a finished RestrictionSet back into the form (used by saved presets). Types the builder does
 * not offer, such as VIEW_TOGETHER, are skipped; a captured location is kept if the set has none.
 */
export function draftFromSet(set: RestrictionSet, keep: RestrictionDraft = emptyDraft()): RestrictionDraft {
  const draft: RestrictionDraft = { ...emptyDraft(), location: keep.location, radiusM: keep.radiusM };
  for (const r of set.restrictions) {
    switch (r.type) {
      case 'NUM_VIEWERS':
        draft.numViewers = r.max;
        break;
      case 'MAX_VIEWERS':
        draft.maxViewers = r.max;
        break;
      case 'ALLOW_PEOPLE':
        draft.allowPeople = [...r.people];
        break;
      case 'DENY_PEOPLE':
        draft.denyPeople = [...r.people];
        break;
      case 'ALLOWED_LOCATION':
        draft.location = { lat: r.lat, lon: r.lon };
        draft.radiusM = r.radiusM;
        break;
      case 'VIEW_TOGETHER':
        continue; // not authorable in this release, so it is not switched on
      default:
        break;
    }
    draft.on[r.type] = true;
  }
  return draft;
}

/**
 * Mistakes that are allowed but almost certainly unintended: a recipient who can never open the
 * content because the sender's own restrictions shut them out. Shown on the summary, not blocking.
 */
export function recipientWarnings(set: RestrictionSet, recipients: string[]): string[] {
  const warnings: string[] = [];
  const allow = hasRestriction(set, 'ALLOW_PEOPLE');
  const deny = hasRestriction(set, 'DENY_PEOPLE');
  for (const person of recipients) {
    // ALLOW_PEOPLE is checked against the viewer's account, so a recipient not on it is always refused.
    if (allow && !allow.people.includes(person)) {
      warnings.push(`${person} is a recipient but not on the "only these people" list, so they will never be able to open it.`);
    }
    // DENY_PEOPLE wins over being a recipient.
    if (deny?.people.includes(person)) {
      warnings.push(`${person} is a recipient but also on the "keep it from" list, so they will never be able to open it.`);
    }
  }
  return warnings;
}
