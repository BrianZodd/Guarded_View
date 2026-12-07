import { useId, useState, type Dispatch, type SetStateAction } from 'react';
import type { RestrictionSet } from '@guarded-view/core';
import { CheckIcon, ChevronIcon, LevelShield } from './icons.tsx';
import { loadSavedPresets, savePreset, type SavedPreset } from './presets.ts';
import { AUTHORABLE_TYPES, draftFromSet, type AuthorableType, type DraftErrors, type RestrictionDraft } from './restrictionForm.ts';
import { toggleRecipient } from './RecipientsStep.tsx';
import { SECURITY_LEVELS, levelDraft, matchLevel, securityLevel } from './securityLevels.ts';

/**
 * Compose step 3 (WBS 10.2): the Restriction Builder. The sender picks one of three security levels
 * (Basic, Sensitive, Classified); "Advanced" opens one switch per restriction (FR-11), the values
 * each needs, and saved or earlier sets (FR-13). The words the recipient later sees come from core's
 * describe.ts; the labels here are only the sender's switches.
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
  const level = matchLevel(draft, recipients);
  // A custom set opens with its switches showing; a level keeps them tucked away.
  const [advanced, setAdvanced] = useState(level === null);
  const anyOn = AUTHORABLE_TYPES.some((t) => draft.on[t]);
  const chosen = level ? securityLevel(level) : null;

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
            <button type="button" className="secondary small" onClick={locateMe}>Use my location</button>
            {locationStatus && <p className="note">{locationStatus}</p>}
            <NumberField label="metres around that spot" value={draft.radiusM} onChange={(n) => setDraft((d) => ({ ...d, radiusM: n }))} />
          </>
        );
      default:
        return null; // the other three have nothing to fill in
    }
  }

  return (
    <section className="card builder">
      <h2 id={`${uid}-levels`}>How protected should it be?</h2>
      <div className="levels" role="radiogroup" aria-labelledby={`${uid}-levels`}>
        {SECURITY_LEVELS.map((l) => (
          <label key={l.id} className={`level-card level-${l.id}`} htmlFor={`${uid}-level-${l.id}`}>
            <input
              id={`${uid}-level-${l.id}`}
              type="radio"
              name={`${uid}-level`}
              value={l.id}
              checked={level === l.id}
              onChange={() => setDraft((d) => levelDraft(l.id, d, recipients))}
            />
            <span className="level-top">
              <LevelShield rank={l.rank} size={34} />
              <span className="level-check" aria-hidden="true"><CheckIcon /></span>
            </span>
            <span className="level-name">{l.name}</span>
            <span className="level-rank">Level {l.rank}</span>
            <span className="level-summary">{l.summary}</span>
            <ul className="level-adds">
              {l.adds.map((a) => <li key={a}>{a}</li>)}
            </ul>
          </label>
        ))}
      </div>

      {chosen?.caveat && <p className="hint">{chosen.caveat}</p>}
      {!level && anyOn && (
        <p className="hint custom" role="status">
          <LevelShield rank={0} size={20} /> Custom: you picked each feature yourself.
        </p>
      )}

      <button
        type="button"
        className="disclosure"
        aria-expanded={advanced}
        aria-controls={`${uid}-advanced`}
        onClick={() => setAdvanced((a) => !a)}
      >
        <ChevronIcon />Advanced: choose each feature
      </button>

      {/* Errors from switches are only possible in a custom set, so they show even with Advanced closed. */}
      {!advanced && Object.keys(errors).some((k) => k !== 'set') && (
        <p className="bad">Something under Advanced needs fixing. Open it to see what.</p>
      )}

      {advanced && (
        <div className="advanced" id={`${uid}-advanced`}>
          {(saved.length > 0 || earlier.length > 0) && (
            <div className="reuse">
              <p className="eyebrow">Start from</p>
              {saved.length > 0 && (
                <div className="chips" role="group" aria-label="Saved restrictions">
                  {saved.map((p) => (
                    <button type="button" key={`saved:${p.name}`} onClick={() => setDraft((d) => draftFromSet(p.set, d))}>{p.name}</button>
                  ))}
                </div>
              )}
              {earlier.length > 0 && (
                <div className="chips" role="group" aria-label="Same as an earlier send">
                  {earlier.map((e, i) => (
                    <button type="button" className="secondary" key={`earlier:${i}`} onClick={() => setDraft((d) => draftFromSet(e.set, d))}>
                      Same as “{e.title}”
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="switches">
            {AUTHORABLE_TYPES.map((type) => (
              <div className={draft.on[type] ? 'restriction on' : 'restriction'} key={type}>
                <label className="toggle" htmlFor={`${uid}-${type}`}>
                  <span>{LABELS[type].label}</span>
                  <input id={`${uid}-${type}`} type="checkbox" role="switch" checked={draft.on[type]} onChange={(e) => toggle(type, e.target.checked)} />
                </label>
                {LABELS[type].note && <p className="note">{LABELS[type].note}</p>}
                {draft.on[type] && fields(type) && <div className="restriction-fields">{fields(type)}</div>}
                {errors[type] && <p className="bad">{errors[type]}</p>}
              </div>
            ))}
          </div>

          <div className="save-preset">
            <input type="text" aria-label="Name these restrictions" placeholder="Save these settings as…" maxLength={40} value={presetName} onChange={(e) => setPresetName(e.target.value)} />
            <button type="button" className="secondary" disabled={!built || !presetName.trim()} onClick={save}>Save</button>
          </div>
        </div>
      )}

      {errors.set && <p className="bad">{errors.set}</p>}
    </section>
  );
}

/** A whole-number input. An empty box is NaN, which the builder reports instead of guessing a number. */
function NumberField({ label, value, onChange }: { label: string; value: number; onChange(n: number): void }) {
  const id = useId();
  return (
    <label className="field inline" htmlFor={id}>
      <input id={id} type="number" min={1} step={1} inputMode="numeric" value={Number.isNaN(value) ? '' : value} onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))} />
      <span>{label}</span>
    </label>
  );
}

/** A tick list of accounts, reusing the recipients step's toggle so both lists behave the same. */
function PeopleField({ people, selected, onChange }: { people: string[]; selected: string[]; onChange(list: string[]): void }) {
  const uid = useId();
  return (
    <div className="checklist people">
      {people.map((person) => (
        <label key={person} htmlFor={`${uid}-${person}`} className="person" data-initial={person.charAt(0).toUpperCase()}>
          <input id={`${uid}-${person}`} type="checkbox" checked={selected.includes(person)} onChange={(e) => onChange(toggleRecipient(selected, person, e.target.checked))} />
          <span>{person}</span>
        </label>
      ))}
    </div>
  );
}
