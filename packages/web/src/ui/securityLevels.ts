import { hasRestriction, type RestrictionSet } from '@guarded-view/core';
import { AUTHORABLE_TYPES, emptyDraft, type AuthorableType, type RestrictionDraft } from './restrictionForm.ts';

/**
 * FR-11, FR-13: three ready-made security levels, so a sender picks one card instead of setting every
 * switch. Each level adds to the one below it. The per-restriction switches stay under "Advanced"
 * for anyone who wants a custom set; a set that matches no level is shown as "Custom".
 */

export type SecurityLevelId = 'basic' | 'sensitive' | 'classified';

export interface SecurityLevel {
  id: SecurityLevelId;
  name: string;
  rank: 1 | 2 | 3;
  /** One line under the name. */
  summary: string;
  /** What the level adds, in the sender's words. */
  adds: string[];
  /** A limit the sender should know before picking it. */
  caveat?: string;
  /** The switches this level turns on; NUM_VIEWERS is always 1 and ALLOW_PEOPLE is the recipients. */
  types: readonly AuthorableType[];
}

// Each level's `types` is a superset of the one before; securityLevels.test.ts holds that invariant.
export const SECURITY_LEVELS: readonly SecurityLevel[] = [
  {
    id: 'basic',
    name: 'Basic',
    rank: 1,
    summary: 'For everyday private photos.',
    adds: ['Only the people you pick can open it', 'Hidden while anyone else is in front of their screen'],
    types: ['NUM_VIEWERS', 'ALLOW_PEOPLE'],
  },
  {
    id: 'sensitive',
    name: 'Sensitive',
    rank: 2,
    summary: 'For personal or work documents.',
    adds: ['Everything in Basic', 'Hidden while another phone is pointed at the screen'],
    types: ['NUM_VIEWERS', 'ALLOW_PEOPLE', 'NO_EXT_RECORDING'],
  },
  {
    id: 'classified',
    name: 'Classified',
    rank: 3,
    summary: 'For things that must never leak.',
    adds: [
      'Everything in Sensitive',
      'Hidden while a second screen or projector is connected',
      'A picture of their surroundings comes with any unlock request, if they agree',
    ],
    caveat: 'A phone cannot confirm it has no second screen, so on a phone it stays hidden until you unlock it.',
    types: ['NUM_VIEWERS', 'ALLOW_PEOPLE', 'NO_EXT_RECORDING', 'NO_EXT_DISPLAY', 'RECORD_SA'],
  },
];

export function securityLevel(id: SecurityLevelId): SecurityLevel {
  return SECURITY_LEVELS.find((l) => l.id === id)!;
}

/** The form for `id`: one viewer, only the recipients, plus the level's checks. A captured location is kept. */
export function levelDraft(id: SecurityLevelId, current: RestrictionDraft, recipients: string[]): RestrictionDraft {
  const draft: RestrictionDraft = { ...emptyDraft(), location: current.location, radiusM: current.radiusM };
  for (const type of securityLevel(id).types) draft.on[type] = true;
  draft.numViewers = 1;
  draft.allowPeople = [...recipients].sort();
  return draft;
}

/**
 * Which level a finished set is, judged by its shape: exactly that level's types with one viewer.
 * The people on ALLOW_PEOPLE are not compared, so a received package can be labelled without
 * knowing who else it went to.
 */
export function levelOfSet(set: RestrictionSet): SecurityLevelId | null {
  const types = new Set(set.restrictions.map((r) => r.type));
  if (hasRestriction(set, 'NUM_VIEWERS')?.max !== 1) return null;
  const level = SECURITY_LEVELS.find((l) => l.types.length === types.size && l.types.every((t) => types.has(t)));
  return level?.id ?? null;
}

/** The level the form currently matches for these recipients, or null for a custom set. */
export function matchLevel(draft: RestrictionDraft, recipients: string[]): SecurityLevelId | null {
  // Compared on the form itself, not the built set, so a level still matches before anyone is picked.
  if (draft.numViewers !== 1) return null;
  const on = AUTHORABLE_TYPES.filter((t) => draft.on[t]);
  const level = SECURITY_LEVELS.find((l) => l.types.length === on.length && l.types.every((t) => draft.on[t]));
  if (!level) return null;
  const people = [...new Set(draft.allowPeople)].sort();
  const wanted = [...new Set(recipients)].sort();
  return people.length === wanted.length && people.every((p, i) => p === wanted[i]) ? level.id : null;
}

/**
 * The recipients changed: a form that was on a level follows them onto the same level, so
 * "only the people you pick" keeps meaning exactly those people. A custom form is left alone.
 */
export function followRecipients(draft: RestrictionDraft, before: string[], after: string[]): RestrictionDraft {
  const id = matchLevel(draft, before);
  return id ? levelDraft(id, draft, after) : draft;
}
