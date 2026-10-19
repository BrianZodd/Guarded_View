import { useEffect, useMemo, useState } from 'react';
import type { RestrictionSet } from '@guarded-view/core';
import type { ApiClient } from '../api.ts';
import { ContentStep, contentReady, type ComposeContent } from './ContentStep.tsx';
import { PreSendSummary } from './PreSendSummary.tsx';
import { RecipientsStep } from './RecipientsStep.tsx';
import { RestrictionBuilder } from './RestrictionBuilder.tsx';
import { buildRestrictionSet, emptyDraft, type RestrictionDraft } from './restrictionForm.ts';

/**
 * The sender's authoring flow in exactly four steps (NFR-18): content, recipients, restrictions,
 * review. Steps 1-2 are WBS 10.1 (Composer UI), steps 3-4 are WBS 10.2 (Restriction Builder and
 * pre-send summary). What Send does is passed in, because sealing and uploading the package are
 * WBS 10.4 and 10.5; without it the flow ends at the summary.
 */

/** Everything the sender chose, handed to `onSend` once the summary is confirmed. */
export interface ComposeResult {
  title: string;
  content: ComposeContent;
  recipients: string[];
  restrictions: RestrictionSet;
}

interface ComposeProps {
  /** Only the account list is needed here. */
  api: Pick<ApiClient, 'users'>;
  /** The signed-in account, left out of the recipient list. */
  self: string;
  /** Leave the flow: cancel on step 1, or after a successful send. */
  onDone(): void;
  /** Seal and upload the package. Absent until WBS 10.4 and 10.5, which keeps Send switched off. */
  onSend?: (result: ComposeResult) => Promise<void>;
}

export const STEP_NAMES = ['Content', 'Recipients', 'Restrictions', 'Review'] as const;

export function Compose({ api, self, onDone, onSend }: ComposeProps) {
  const [step, setStep] = useState(0);
  const [content, setContent] = useState<ComposeContent | null>(null);
  const [title, setTitle] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [draft, setDraft] = useState<RestrictionDraft>(emptyDraft);
  const [people, setPeople] = useState<string[] | null>(null);
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Load the account list once; ignore the answer if the screen closed first.
  useEffect(() => {
    let live = true;
    api.users().then(
      (ids) => { if (live) setPeople(ids.filter((id) => id !== self).sort()); },
      () => { if (live) setPeopleError('The list of people could not be loaded. Check the connection and try again.'); },
    );
    return () => { live = false; };
  }, [api, self]);

  // Re-check the restrictions on every edit, so errors and the summary are always current.
  const built = useMemo(() => buildRestrictionSet(draft), [draft]);

  // Whether the current step is complete enough to move on.
  const ready = [contentReady(content, title), recipients.length > 0, built.ok, true][step] ?? false;

  /** Step 4's button: hand everything to the sender function, then leave the flow. */
  async function send() {
    if (!onSend || !content || !built.ok) return;
    setSending(true);
    setSendError(null);
    try {
      await onSend({ title: title.trim(), content, recipients, restrictions: built.set });
      onDone();
    } catch {
      setSendError('Sending failed. Nothing was sent; try again.');
      setSending(false);
    }
  }

  return (
    <main>
      <h1>Protect something</h1>

      {/* The "1 2 3 4" progress row from BLUEPRINT.md Stage 6. */}
      <ol className="steps">
        {STEP_NAMES.map((name, i) => (
          <li key={name} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
            <span>{i + 1}</span> {name}
          </li>
        ))}
      </ol>

      {step === 0 && <ContentStep content={content} title={title} onContent={setContent} onTitle={setTitle} />}
      {step === 1 && <RecipientsStep people={people} error={peopleError} selected={recipients} onChange={setRecipients} />}
      {step === 2 && (
        <RestrictionBuilder
          draft={draft}
          setDraft={setDraft}
          errors={built.ok ? {} : built.errors}
          built={built.ok ? built.set : null}
          people={people ?? []}
          recipients={recipients}
        />
      )}
      {step === 3 && content && built.ok && (
        <PreSendSummary title={title} content={content} recipients={recipients} restrictions={built.set} />
      )}

      <div className="actions">
        {step === 0
          ? <button type="button" className="secondary" onClick={onDone}>Cancel</button>
          : <button type="button" className="secondary" disabled={sending} onClick={() => setStep(step - 1)}>Back</button>}
        {step < 3
          ? <button type="button" disabled={!ready} onClick={() => setStep(step + 1)}>Next</button>
          : <button type="button" disabled={!onSend || sending} onClick={send}>{sending ? 'Sending…' : 'Send'}</button>}
      </div>

      {step === 3 && !onSend && (
        <p className="note">Sending is switched off in this build: sealing and uploading the package are WBS 10.4 and 10.5.</p>
      )}
      {sendError && <p className="bad">{sendError}</p>}
    </main>
  );
}
