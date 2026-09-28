import { describe, expect, it } from 'vitest';
import { RESTRICTION_TYPES, parseRestrictionSet, type RestrictionSet } from '@guarded-view/core';
import {
  AUTHORABLE_TYPES, buildRestrictionSet, draftFromSet, emptyDraft, recipientWarnings, type RestrictionDraft,
} from './restrictionForm.ts';

/** A draft with the given switches on; everything else as a fresh form. */
function draftWith(on: Partial<RestrictionDraft['on']>, values: Partial<Omit<RestrictionDraft, 'on'>> = {}): RestrictionDraft {
  const draft = emptyDraft();
  return { ...draft, ...values, on: { ...draft.on, ...on } };
}

describe('restriction builder logic (WBS 10.2)', () => {
  it('offers the eight authorable types and hides VIEW_TOGETHER while it is deferred', () => {
    expect(AUTHORABLE_TYPES).toHaveLength(8);
    expect(AUTHORABLE_TYPES).not.toContain('VIEW_TOGETHER');
    // Same order as the frozen type list, so the summary order never changes.
    expect(AUTHORABLE_TYPES).toEqual(RESTRICTION_TYPES.filter((t) => t !== 'VIEW_TOGETHER'));
  });

  it('FR-11: every switch on builds a set that the recipient-side validator accepts unchanged', () => {
    const draft = draftWith(
      Object.fromEntries(AUTHORABLE_TYPES.map((t) => [t, true])),
      { numViewers: 1, maxViewers: 3, allowPeople: ['brian'], denyPeople: ['fergie'], location: { lat: 26.37, lon: -80.1 }, radiusM: 250 },
    );
    const result = buildRestrictionSet(draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.set.restrictions.map((r) => r.type)).toEqual([...AUTHORABLE_TYPES]);
    expect(parseRestrictionSet(result.set)).toEqual(result.set);
    expect(result.set.restrictions).toContainEqual({ type: 'ALLOWED_LOCATION', lat: 26.37, lon: -80.1, radiusM: 250 });
  });

  it('FR-11: with nothing switched on there is no set, only a request to pick one', () => {
    expect(buildRestrictionSet(emptyDraft())).toEqual({ ok: false, errors: { set: 'Pick at least one restriction.' } });
  });

  it('viewer counts must be whole numbers from 1 to 1000', () => {
    for (const bad of [0, -1, 1.5, 1001, Number.NaN]) {
      const result = buildRestrictionSet(draftWith({ NUM_VIEWERS: true, MAX_VIEWERS: true }, { numViewers: bad, maxViewers: bad }));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors.NUM_VIEWERS).toBeTruthy();
      expect(result.errors.MAX_VIEWERS).toBeTruthy();
    }
    expect(buildRestrictionSet(draftWith({ NUM_VIEWERS: true }, { numViewers: 1000 })).ok).toBe(true);
  });

  it('people lists need at least one person, and are sorted and de-duplicated', () => {
    const empty = buildRestrictionSet(draftWith({ ALLOW_PEOPLE: true, DENY_PEOPLE: true }));
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.errors.ALLOW_PEOPLE).toBe('Pick at least one person.');
      expect(empty.errors.DENY_PEOPLE).toBe('Pick at least one person.');
    }
    const filled = buildRestrictionSet(draftWith({ ALLOW_PEOPLE: true }, { allowPeople: ['fergie', 'brian', 'brian'] }));
    expect(filled.ok && filled.set.restrictions[0]).toEqual({ type: 'ALLOW_PEOPLE', people: ['brian', 'fergie'] });
  });

  it('ALLOWED_LOCATION needs a captured location and a radius from 1 m to 100 km', () => {
    const noPlace = buildRestrictionSet(draftWith({ ALLOWED_LOCATION: true }));
    expect(!noPlace.ok && noPlace.errors.ALLOWED_LOCATION).toBe('Tap "Use my location" to set the place.');
    for (const radiusM of [0, 100_001, Number.NaN]) {
      const bad = buildRestrictionSet(draftWith({ ALLOWED_LOCATION: true }, { location: { lat: 1, lon: 2 }, radiusM }));
      expect(bad.ok).toBe(false);
    }
  });

  it('FR-13: a saved set loads back into the same switches and values', () => {
    const set: RestrictionSet = {
      version: 1,
      restrictions: [{ type: 'MAX_VIEWERS', max: 4 }, { type: 'DENY_PEOPLE', people: ['brian'] }, { type: 'NO_EXT_DISPLAY' }],
    };
    const draft = draftFromSet(set);
    expect(draft.on.MAX_VIEWERS && draft.on.DENY_PEOPLE && draft.on.NO_EXT_DISPLAY).toBe(true);
    expect(draft.on.NUM_VIEWERS).toBe(false);
    const rebuilt = buildRestrictionSet(draft);
    expect(rebuilt.ok && rebuilt.set).toEqual(set);
  });

  it('a saved VIEW_TOGETHER is not switched on, because the builder does not offer it', () => {
    const draft = draftFromSet({ version: 1, restrictions: [{ type: 'VIEW_TOGETHER', people: ['a', 'b'] }, { type: 'RECORD_SA' }] });
    expect(Object.entries(draft.on).filter(([, on]) => on).map(([t]) => t)).toEqual(['RECORD_SA']);
  });

  it('warns when a recipient is shut out by the sender’s own people lists', () => {
    const set: RestrictionSet = {
      version: 1,
      restrictions: [{ type: 'ALLOW_PEOPLE', people: ['brian'] }, { type: 'DENY_PEOPLE', people: ['fergie'] }],
    };
    const warnings = recipientWarnings(set, ['brian', 'christopher', 'fergie']);
    expect(warnings).toHaveLength(3); // christopher not allowed; fergie not allowed and denied
    expect(warnings.some((w) => w.startsWith('christopher'))).toBe(true);
    expect(recipientWarnings(set, ['brian'])).toEqual([]);
  });
});
