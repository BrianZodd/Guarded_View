import { describe, expect, it } from 'vitest';
import { RESTRICTION_TYPES, RestrictionValidationError, hasRestriction, parseRestrictionSet } from './restrictions.ts';

describe('restriction model (FR-11, NFR-04)', () => {
  it('has exactly the nine patent restriction types, in patent order', () => {
    expect(RESTRICTION_TYPES).toEqual([
      'NUM_VIEWERS',
      'MAX_VIEWERS',
      'ALLOW_PEOPLE',
      'DENY_PEOPLE',
      'VIEW_TOGETHER',
      'ALLOWED_LOCATION',
      'NO_EXT_RECORDING',
      'NO_EXT_DISPLAY',
      'RECORD_SA',
    ]);
  });

  it('accepts one of every type', () => {
    const set = parseRestrictionSet({
      version: 1,
      restrictions: [
        { type: 'NUM_VIEWERS', max: 1 },
        { type: 'MAX_VIEWERS', max: 3 },
        { type: 'ALLOW_PEOPLE', people: ['fergie', 'brian'] },
        { type: 'DENY_PEOPLE', people: ['mallory'] },
        { type: 'VIEW_TOGETHER', people: ['amaurys', 'christopher'] },
        { type: 'ALLOWED_LOCATION', lat: 26.3712, lon: -80.1021, radiusM: 250 },
        { type: 'NO_EXT_RECORDING' },
        { type: 'NO_EXT_DISPLAY' },
        { type: 'RECORD_SA' },
      ],
    });
    expect(set.restrictions).toHaveLength(9);
    expect(hasRestriction(set, 'ALLOW_PEOPLE')?.people).toEqual(['brian', 'fergie']);
  });

  it('drops unknown fields and sorts and dedupes people', () => {
    const set = parseRestrictionSet({
      version: 1,
      restrictions: [{ type: 'DENY_PEOPLE', people: ['z', 'a', 'z'], extra: 'ignored' }],
    });
    expect(set.restrictions[0]).toEqual({ type: 'DENY_PEOPLE', people: ['a', 'z'] });
  });

  it.each([
    [{}, 'restrictionSet.version'],
    [{ version: 1, restrictions: [] }, 'restrictionSet.restrictions'],
    [{ version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 0 }] }, 'restrictionSet.restrictions[0].max'],
    [{ version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1.5 }] }, 'restrictionSet.restrictions[0].max'],
    [{ version: 1, restrictions: [{ type: 'ALLOW_PEOPLE', people: [] }] }, 'restrictionSet.restrictions[0].people'],
    [{ version: 1, restrictions: [{ type: 'ALLOWED_LOCATION', lat: 91, lon: 0, radiusM: 10 }] }, 'restrictionSet.restrictions[0].lat'],
    [{ version: 1, restrictions: [{ type: 'SELF_DESTRUCT' }] }, 'restrictionSet.restrictions[0].type'],
    [{ version: 1, restrictions: [{ type: 'RECORD_SA' }, { type: 'RECORD_SA' }] }, 'restrictionSet.restrictions'],
  ])('rejects %j at %s', (input, path) => {
    let caught: unknown;
    try {
      parseRestrictionSet(input);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(RestrictionValidationError);
    expect((caught as RestrictionValidationError).path).toBe(path);
  });
});
