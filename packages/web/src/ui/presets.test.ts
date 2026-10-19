import { beforeEach, describe, expect, it } from 'vitest';
import type { RestrictionSet } from '@guarded-view/core';
import { BUILT_IN_PRESETS, MAX_SAVED_PRESETS, PRESETS_KEY, loadSavedPresets, savePreset } from './presets.ts';
import { buildRestrictionSet, emptyDraft } from './restrictionForm.ts';

const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };

describe('presets (FR-13)', () => {
  beforeEach(() => localStorage.clear());

  it('FR-13: "Only them, alone" is NUM_VIEWERS 1 plus ALLOW_PEOPLE for exactly the recipients', () => {
    const preset = BUILT_IN_PRESETS.find((p) => p.name === 'Only them, alone');
    const result = buildRestrictionSet(preset!.apply(emptyDraft(), ['fergie', 'brian']));
    expect(result.ok && result.set).toEqual({
      version: 1,
      restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'ALLOW_PEOPLE', people: ['brian', 'fergie'] }],
    });
  });

  it('FR-13: "Private, here" adds a 100 m ALLOWED_LOCATION and keeps a location already captured', () => {
    const preset = BUILT_IN_PRESETS.find((p) => p.name === 'Private, here')!;
    // Without a location yet, the builder asks for one instead of inventing it.
    const noPlace = buildRestrictionSet(preset.apply(emptyDraft(), ['brian']));
    expect(!noPlace.ok && noPlace.errors.ALLOWED_LOCATION).toBeTruthy();
    const here = { ...emptyDraft(), location: { lat: 26.37, lon: -80.1 } };
    const result = buildRestrictionSet(preset.apply(here, ['brian']));
    expect(result.ok && result.set.restrictions).toContainEqual({ type: 'ALLOWED_LOCATION', lat: 26.37, lon: -80.1, radiusM: 100 });
  });

  it('FR-13: saved sets persist under gv.presets, and saving a name again replaces it', () => {
    savePreset('Just me', ALONE);
    savePreset('Just me', { version: 1, restrictions: [{ type: 'NO_EXT_DISPLAY' }] });
    const loaded = loadSavedPresets();
    expect(loaded).toEqual([{ name: 'Just me', set: { version: 1, restrictions: [{ type: 'NO_EXT_DISPLAY' }] } }]);
    expect(JSON.parse(localStorage.getItem(PRESETS_KEY) ?? '[]')).toHaveLength(1);
  });

  it('keeps only the newest ten saved sets', () => {
    for (let i = 0; i < MAX_SAVED_PRESETS + 2; i++) savePreset(`set ${i}`, ALONE);
    const names = loadSavedPresets().map((p) => p.name);
    expect(names).toHaveLength(MAX_SAVED_PRESETS);
    expect(names[0]).toBe('set 2');
  });

  it('skips corrupt or invalid entries instead of breaking the screen', () => {
    localStorage.setItem(PRESETS_KEY, JSON.stringify([
      { name: 'good', set: ALONE },
      { name: 'bad type', set: { version: 1, restrictions: [{ type: 'TELEPATHY' }] } },
      { name: '', set: ALONE },
      'nonsense',
    ]));
    expect(loadSavedPresets().map((p) => p.name)).toEqual(['good']);
    localStorage.setItem(PRESETS_KEY, '{not json');
    expect(loadSavedPresets()).toEqual([]);
  });
});
