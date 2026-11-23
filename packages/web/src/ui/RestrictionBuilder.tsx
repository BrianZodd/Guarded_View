import { useId, useState, type Dispatch, type SetStateAction } from 'react';
import type { RestrictionSet } from '@guarded-view/core';
import { BUILT_IN_PRESETS, loadSavedPresets, savePreset, type SavedPreset } from './presets.ts';
import { AUTHORABLE_TYPES, draftFromSet, type AuthorableType, type DraftErrors, type RestrictionDraft } from './restrictionForm.ts';
import { toggleRecipient } from './RecipientsStep.tsx';

/**
 * Compose step 3 (WBS 10.2): the Restriction Builder. One switch per restriction the sender may
 * attach (FR-11), the values each one needs, and presets (FR-13). The words the recipient later sees
 * come from core's describe.ts; the labels here are only the sender's switches.
 */

/** Switch labels and the notes BLUEPRINT.md Stage 6 asks for under specific switches. */
export const LABELS: Record<AuthorableType, { label: string; note?: string }> = {
  NUM_VIEWERS: { label: 'Limit how many people can look at once' },
  MAX_VIEWERS: { label: 'Limit how many people can see it, across every time it is opened' },
  ALLOW_PEOPLE: { label: 'Only these people may open it' },
  DENY_PEOPLE: { label: 'Keep it from these people' },
  ALLOWED_LOCATION: {
    label: 'Only open it near a place',
    note: 'The place travels with the package, where the server can see it, so the recipient’s phone can check it. The phone’s whole location fix must fall inside the circle.',
  },
  NO_EXT_RECORDING: {
    label: 'No other phone in view',
    note: 'The recipient’s camera looks for other phones only. A different kind of recorder, or a phone out of view, is not noticed.',
  },
  NO_EXT_DISPLAY: {
    label: 'No second screen or projector',
    note: 'Checks that the device sees only its own built-in screen. A laptop can check this; on a phone the content stays hidden unless you unlock it. A projector that only mirrors the screen may not be noticed.',
  },
  RECORD_SA: {
    label: 'Send me a picture if it stays locked for them',
    note: 'Only if they agree when they open it: one small picture of their surroundings comes with the unlock request.',
  },
};

/** The restrictions of one earlier send, offered for reuse (FR-13). */
export interface EarlierSet {
  title: string;
  set: RestrictionSet;
}

interface RestrictionBuilderProps {
  draft: RestrictionDraft;
  /** React's state setter; always called with an updater so late answers (like location) never undo newer edits. */
  setDraft: Dispatch<SetStateAction<RestrictionDraft>>;
  /** Per-switch problems from `buildRestrictionSet`. */
  errors: DraftErrors;
  /** The valid set, when there is one, so it can be saved as a preset. */
  built: RestrictionSet | null;
  /** Accounts the sender can name in ALLOW_PEOPLE / DENY_PEOPLE. */
  people: string[];
  recipients: string[];
  /** The sender's earlier sends, newest first; each button copies that send's restrictions (FR-13). */
  earlier?: EarlierSet[];
}

export function RestrictionBuilder({ draft, setDraft, errors, built, people, recipients, earlier = [] }: RestrictionBuilderProps) {
  // Saved presets are read once from this device's storage.
  const [saved, setSaved] = useState<SavedPreset[]>(() => loadSavedPresets());
  const [presetName, setPresetName] = useState('');
  const [locationStatus, setLocationStatus] = useState<string | null>(null);
  const uid = useId();

  /** Flip one switch. Turning on "only these people" with nobody picked starts from the recipients. */
  function toggle(type: AuthorableType, on: boolean) {
    setDraft((d) => {
      const next = { ...d, on: { ...d.on, [type]: on } };
      if (type === 'ALLOW_PEOPLE' && on && d.allowPeople.length === 0) next.allowPeople = [...recipients];
      return next;
    });
  }

  /** Ask the browser where the sender is and centre ALLOWED_LOCATION there (the browser asks permission first). */
  function locateMe() {
    if (!('geolocation' in navigator)) {
      setLocationStatus('This browser cannot share its location.');
      return;
    }
    setLocationStatus('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDraft((d) => ({ ...d, location: { lat: pos.coords.latitude, lon: pos.coords.longitude } }));
        setLocationStatus(`Set to where you are now (accurate to about ${Math.round(pos.coords.accuracy)} m).`);
      },
      (err) => setLocationStatus(err.code === err.PERMISSION_DENIED ? 'Location permission was refused.' : 'Your location could not be found.'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }

  /** Store the current valid set under a name, replacing one with the same name. */
  function save() {
    if (!built || !presetName.trim()) return;
    setSaved(savePreset(presetName, built));
    setPresetName('');
  }

  /** The inputs a switched-on restriction needs. */
  function fields(type: AuthorableType) {
    switch (type) {
      case 'NUM_VIEWERS':
        return <NumberField label="people at a time" value={draft.numViewers} onChange={(n) => setDraft((d) => ({ ...d, numViewers: n }))} />;
      case 'MAX_VIEWERS':
        return <NumberField label="people in total for each recipient, across every opening" value={draft.maxViewers} onChange={(n) => setDraft((d) => ({ ...d, maxViewers: n }))} />;
      case 'ALLOW_PEOPLE':
        return <PeopleField people={people} selected={draft.allowPeople} onChange={(list) => setDraft((d) => ({ ...d, allowPeople: list }))} />;
      case 'DENY_PEOPLE':
        return <PeopleField people={people} selected={draft.denyPeople} onChange={(list) => setDraft((d) => ({ ...d, denyPeople: list }))} />;
      case 'ALLOWED_LOCATION':
        return (
          <>
            <button type="button" onClick={locateMe}>Use my location</button>
            {locationStatus && <p className="note">{locationStatus}</p>}
            <NumberField label="metres around that spot" value={draft.radiusM} onChange={(n) => setDraft((d) => ({ ...d, radiusM: n }))} />
          </>
        );
      default:
        return null; // the other three have nothing to fill in
    }
  }

  return (
    <section className="card">
      <div className="chips" role="group" aria-label="Presets">
        {BUILT_IN_PRESETS.map((p) => (
          <button type="button" key={p.name} onClick={() => setDraft((d) => p.apply(d, recipients))}>{p.name}</button>
        ))}
        {saved.map((p) => (
          <button type="button" key={`saved:${p.name}`} onClick={() => setDraft((d) => draftFromSet(p.set, d))}>{p.name}</button>
        ))}
      </div>
      {earlier.length > 0 && (
        <div className="chips" role="group" aria-label="Same as an earlier send">
          {earlier.map((e, i) => (
            <button type="button" className="secondary" key={`earlier:${i}`} onClick={() => setDraft((d) => draftFromSet(e.set, d))}>
              Same as “{e.title}”
            </button>
          ))}
        </div>
      )}

      {AUTHORABLE_TYPES.map((type) => (
        <div className="restriction" key={type}>
          <label className="toggle" htmlFor={`${uid}-${type}`}>
            <input id={`${uid}-${type}`} type="checkbox" checked={draft.on[type]} onChange={(e) => toggle(type, e.target.checked)} />
            <span>{LABELS[type].label}</span>
          </label>
          {draft.on[type] && fields(type)}
          {errors[type] && <p className="bad">{errors[type]}</p>}
          {LABELS[type].note && <p className="note">{LABELS[type].note}</p>}
        </div>
      ))}

      {errors.set && <p className="note">{errors.set}</p>}

      <div className="save-preset">
        <input type="text" aria-label="Name these restrictions" placeholder="Name these restrictions" maxLength={40} value={presetName} onChange={(e) => setPresetName(e.target.value)} />
        <button type="button" disabled={!built || !presetName.trim()} onClick={save}>Save</button>
      </div>
    </section>
  );
}

/** A whole-number input. An empty box is NaN, which the builder reports instead of guessing a number. */
function NumberField({ label, value, onChange }: { label: string; value: number; onChange(n: number): void }) {
  const id = useId();
  return (
    <label className="field inline" htmlFor={id}>
      <input id={id} type="number" min={1} step={1} value={Number.isNaN(value) ? '' : value} onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))} />
      <span>{label}</span>
    </label>
  );
}

/** A tick list of accounts, reusing the recipients step's toggle so both lists behave the same. */
function PeopleField({ people, selected, onChange }: { people: string[]; selected: string[]; onChange(list: string[]): void }) {
  const uid = useId();
  return (
    <div className="checklist">
      {people.map((person) => (
        <label key={person} htmlFor={`${uid}-${person}`}>
          <input id={`${uid}-${person}`} type="checkbox" checked={selected.includes(person)} onChange={(e) => onChange(toggleRecipient(selected, person, e.target.checked))} />
          <span>{person}</span>
        </label>
      ))}
    </div>
  );
}
