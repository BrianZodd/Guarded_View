import { describe, expect, it } from 'vitest';
import { buildRestrictionSet, emptyDraft } from './restrictionForm.ts';
import { SECURITY_LEVELS, followRecipients, levelDraft, levelOfSet, matchLevel } from './securityLevels.ts';

describe('security levels (FR-11, FR-13)', () => {
  it('FR-13: Basic is one viewer and only the recipients, the same set "Only them, alone" was', () => {
    const result = buildRestrictionSet(levelDraft('basic', emptyDraft(), ['fergie', 'brian']));
    expect(result.ok && result.set).toEqual({
      version: 1,
      restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'ALLOW_PEOPLE', people: ['brian', 'fergie'] }],
    });
  });

  it('FR-11: each level keeps everything the level below it has, and adds to it', () => {
    for (let i = 1; i < SECURITY_LEVELS.length; i++) {
      const below = SECURITY_LEVELS[i - 1]!.types;
      const here = SECURITY_LEVELS[i]!.types;
      expect(below.every((t) => here.includes(t))).toBe(true);
      expect(here.length).toBeGreaterThan(below.length);
    }
  });

  it('FR-11: Sensitive adds the phone check; Classified adds the screen check and the picture', () => {
    const types = (id: 'sensitive' | 'classified') => {
      const r = buildRestrictionSet(levelDraft(id, emptyDraft(), ['brian']));
      return r.ok ? r.set.restrictions.map((x) => x.type) : [];
    };
    expect(types('sensitive')).toEqual(['NUM_VIEWERS', 'ALLOW_PEOPLE', 'NO_EXT_RECORDING']);
    expect(types('classified')).toEqual(['NUM_VIEWERS', 'ALLOW_PEOPLE', 'NO_EXT_RECORDING', 'NO_EXT_DISPLAY', 'RECORD_SA']);
  });

  it('a form matches a level only with exactly its switches and exactly the recipients', () => {
    const basic = levelDraft('basic', emptyDraft(), ['brian']);
    expect(matchLevel(basic, ['brian'])).toBe('basic');
    expect(matchLevel(basic, ['brian', 'fergie'])).toBe(null);
    expect(matchLevel({ ...basic, on: { ...basic.on, MAX_VIEWERS: true } }, ['brian'])).toBe(null);
    expect(matchLevel({ ...basic, numViewers: 2 }, ['brian'])).toBe(null);
    expect(matchLevel(emptyDraft(), ['brian'])).toBe(null);
    expect(matchLevel(levelDraft('basic', emptyDraft(), []), [])).toBe('basic');
  });

  it('a received set is labelled by its shape, whoever is on its list', () => {
    expect(levelOfSet({ version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'ALLOW_PEOPLE', people: ['x'] }] })).toBe('basic');
    expect(levelOfSet({ version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] })).toBe(null);
  });

  it('a level follows the recipients when they change; a custom form is left alone', () => {
    const basic = levelDraft('sensitive', emptyDraft(), ['brian']);
    expect(followRecipients(basic, ['brian'], ['brian', 'fergie']).allowPeople).toEqual(['brian', 'fergie']);
    const custom = { ...basic, on: { ...basic.on, MAX_VIEWERS: true } };
    expect(followRecipients(custom, ['brian'], ['fergie'])).toBe(custom);
  });

  it('a location already captured survives picking a level', () => {
    const here = { ...emptyDraft(), location: { lat: 26.37, lon: -80.1 } };
    expect(levelDraft('classified', here, ['brian']).location).toEqual({ lat: 26.37, lon: -80.1 });
  });
});
