import { useId } from 'react';

/**
 * Compose step 2 (WBS 10.1): who the package is for (FR-12). Each person ticked here gets their own
 * wrapped copy of the content key at send time; nobody else can unwrap it.
 */

interface RecipientsStepProps {
  /** Everyone the sender can send to (the account list minus the sender); null while it loads. */
  people: string[] | null;
  /** Set when the list could not be loaded. */
  error: string | null;
  selected: string[];
  onChange(selected: string[]): void;
}

/** Adds `person` to the list if `on`, removes them if not, keeping the list in alphabetical order. */
export function toggleRecipient(selected: string[], person: string, on: boolean): string[] {
  const rest = selected.filter((p) => p !== person);
  return on ? [...rest, person].sort() : rest;
}

export function RecipientsStep({ people, error, selected, onChange }: RecipientsStepProps) {
  const uid = useId();
  // Loading and failure get their own messages instead of an empty list that looks like "nobody".
  if (error) return <section className="card"><h2>Who is it for?</h2><p className="bad">{error}</p></section>;
  if (!people) return <section className="card"><h2>Who is it for?</h2><p className="note" role="status">Loading people…</p></section>;
  if (people.length === 0) return <section className="card"><h2>Who is it for?</h2><p className="note">There is nobody else to send to yet.</p></section>;

  return (
    <section className="card">
      <h2>Who is it for?</h2>
      <fieldset className="checklist people">
        <legend className="visually-hidden">Send to</legend>
        {people.map((person) => (
          <label key={person} htmlFor={`${uid}-${person}`} className="person" data-initial={person.charAt(0).toUpperCase()}>
            <input
              id={`${uid}-${person}`}
              type="checkbox"
              checked={selected.includes(person)}
              onChange={(e) => onChange(toggleRecipient(selected, person, e.target.checked))}
            />
            <span>{person}</span>
          </label>
        ))}
      </fieldset>
      <p className="note" role="status">{selected.length === 0 ? 'Pick at least one person. Only the people you pick get a key to open it.' : `${selected.length} selected`}</p>
    </section>
  );
}
