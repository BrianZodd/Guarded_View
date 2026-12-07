import { useEffect, useMemo, useRef, useState } from 'react';
import { canonicalize, type AccountEntry, type PackageSummary, type RestrictionSet } from '@guarded-view/core';
import { ApiError } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import { ContentStep, contentReady, type ComposeContent } from './ContentStep.tsx';
import { linkIdentities, type LinkResult, type LinkedRecipient } from './identityLinker.ts';
import { PreSendSummary } from './PreSendSummary.tsx';
import { RecipientsStep } from './RecipientsStep.tsx';
import { RestrictionBuilder, type EarlierSet } from './RestrictionBuilder.tsx';
import { buildRestrictionSet, emptyDraft, type RestrictionDraft } from './restrictionForm.ts';
import { followRecipients, levelDraft } from './securityLevels.ts';
import { CheckIcon, SendIcon } from './icons.tsx';

/**
 * The sender's authoring flow in exactly four steps (NFR-18): content, recipients, restrictions,
 * review. Steps 1-2 are WBS 10.1 (Composer UI), steps 3-4 are WBS 10.2 (Restriction Builder and
 * pre-send summary). On the review step the Identity Linker (10.3) resolves every name to an account
 * and key. What Send does is passed in: the app seals the package (Package Binder, 10.4, via
 * `seal.ts`) and hands it to its ApiClient (the Uploader, 10.5, against the real server). Without a
 * send function the flow ends at the summary.
 */

/** Everything the sender chose, handed to `onSend` once the summary is confirmed. */
export interface ComposeResult {
  title: string;
  content: ComposeContent;
  recipients: string[];
  restrictions: RestrictionSet;
  /** The recipients resolved by the Identity Linker, each with the key to wrap the content key for. */
  linked: LinkedRecipient[];
}

interface ComposeProps {
  /** The account list, and the inbox when there is one, to offer the restrictions of earlier sends (FR-13). */
  api: Pick<ApiClient, 'users'> & Partial<Pick<ApiClient, 'inbox'>>;
  /** The signed-in account, left out of the recipient list. */
  self: string;
  /** Leave the flow: cancel on step 1, or after a successful send. */
  onDone(): void;
  /** Seal and upload the package. Without it, Send stays switched off. */
  onSend?: (result: ComposeResult) => Promise<void>;
  /** Called once the package is stored: after a send that went through, and after a retry the server answered "already stored". */
  onSent?: (result: ComposeResult) => void;
}

export const STEP_NAMES = ['Content', 'Recipients', 'Restrictions', 'Review'] as const;

// How many earlier sends step 3 offers to copy restrictions from.
const MAX_EARLIER = 5;

/**
 * FR-13: the restriction sets of this account's own earlier sends, newest first, one per distinct set,
 * so the sender can reuse one without saving it as a preset first. Withdrawn sends count too: the
 * restrictions were still the sender's choice.
 */
export function earlierSets(packages: PackageSummary[], self: string): EarlierSet[] {
  const seen = new Set<string>();
  const out: EarlierSet[] = [];
  for (const pkg of [...packages].sort((a, b) => b.createdAt - a.createdAt)) {
    if (pkg.senderId !== self) continue;
    // Two sends with the same rules in a different order are the same set; a set that is not valid is skipped.
    let key: string;
    try {
      key = canonicalize(pkg.restrictions);
    } catch {
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title: pkg.title, set: pkg.restrictions });
    if (out.length === MAX_EARLIER) break;
  }
  return out;
}

export function Compose({ api, self, onDone, onSend, onSent }: ComposeProps) {
  const [step, setStep] = useState(0);
  const [content, setContent] = useState<ComposeContent | null>(null);
  const [title, setTitle] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  // Basic is picked from the start, so the restrictions step is already complete for most sends.
  const [draft, setDraft] = useState<RestrictionDraft>(() => levelDraft('basic', emptyDraft(), []));
  const [accounts, setAccounts] = useState<AccountEntry[] | null>(null);
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const [link, setLink] = useState<LinkResult | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [earlier, setEarlier] = useState<EarlierSet[]>([]);

  // Load the account list once; ignore the answer if the screen closed first.
  useEffect(() => {
    let live = true;
    api.users().then(
      (list) => { if (live) setAccounts(list); },
      () => { if (live) setPeopleError('The list of people could not be loaded. Check the connection and try again.'); },
    );
    return () => { live = false; };
  }, [api, self]);

  // FR-13: the restrictions of earlier sends, offered on step 3. Optional: without them, nothing changes.
  useEffect(() => {
    if (!api.inbox) return;
    let live = true;
    api.inbox().then(
      (list) => { if (live) setEarlier(earlierSets(list, self)); },
      () => {},
    );
    return () => { live = false; };
  }, [api, self]);

  // The names shown on screen: every account but the sender's own, alphabetical.
  const people = useMemo(() => accounts?.map((a) => a.id).filter((id) => id !== self).sort() ?? null, [accounts, self]);

  // Re-check the restrictions on every edit, so errors and the summary are always current.
  const built = useMemo(() => buildRestrictionSet(draft), [draft]);

  // On the review step, resolve every name to an account and key (WBS 10.3). Re-runs if the sender
  // goes back and changes anything; a stale answer from an earlier run is ignored.
  useEffect(() => {
    setLink(null);
    if (step !== 3 || !accounts || !built.ok) return;
    let live = true;
    linkIdentities(accounts, recipients, built.set).then(
      (result) => { if (live) setLink(result); },
      () => { if (live) setLink({ ok: false, problems: ['The recipients could not be checked. Try again.'] }); },
    );
    return () => { live = false; };
  }, [step, accounts, recipients, built]);

  /** New recipients; a form on a security level follows them, so its people list stays exactly the recipients. */
  function changeRecipients(next: string[]): void {
    setDraft((d) => followRecipients(d, recipients, next));
    setRecipients(next);
  }

  // Whether the current step is complete enough to move on.
  const ready = [contentReady(content, title), recipients.length > 0, built.ok, true][step] ?? false;

  // One result object per composition: it is the key the sender function seals under, so a retry
  // carries the same package id. Any edit (or a fresh link check) makes a new composition.
  const result = useMemo<ComposeResult | null>(
    () => (content && built.ok && link?.ok ? { title: title.trim(), content, recipients, restrictions: built.set, linked: link.recipients } : null),
    [content, built, link, title, recipients],
  );
  const attempted = useRef<ComposeResult | null>(null);

  /** Step 4's button: hand everything to the sender function, then leave the flow. */
  async function send() {
    // Nothing is handed on unless every name resolved (fail closed).
    if (!onSend || !result) return;
    const retry = attempted.current === result;
    attempted.current = result;
    setSending(true);
    setSendError(null);
    try {
      await onSend(result);
      onSent?.(result);
      onDone();
    } catch (err) {
      // The server refuses a reused id; on a retry of the same package that means the first try got through.
      if (retry && err instanceof ApiError && err.status === 409) {
        onSent?.(result);
        onDone();
        return;
      }
      // The Uploader's errors are already in plain words; anything else gets a general message.
      setSendError(err instanceof ApiError ? err.message : 'Sending failed. Nothing was sent; try again.');
      setSending(false);
    }
  }

  return (
    <main className="compose">
      <h1>Protect something</h1>

      {/* The "1 2 3 4" progress row from BLUEPRINT.md Stage 6. */}
      <ol className="steps" aria-label={`Step ${step + 1} of ${STEP_NAMES.length}`}>
        {STEP_NAMES.map((name, i) => (
          <li key={name} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
            <span>{i < step ? <CheckIcon /> : i + 1}</span> {name}
          </li>
        ))}
      </ol>

      {step === 0 && <ContentStep content={content} title={title} onContent={setContent} onTitle={setTitle} />}
      {step === 1 && <RecipientsStep people={people} error={peopleError} selected={recipients} onChange={changeRecipients} />}
      {step === 2 && (
        <RestrictionBuilder
          draft={draft}
          setDraft={setDraft}
          errors={built.ok ? {} : built.errors}
          built={built.ok ? built.set : null}
          people={people ?? []}
          recipients={recipients}
          earlier={earlier}
        />
      )}
      {step === 3 && content && built.ok && (
        <PreSendSummary title={title} content={content} recipients={recipients} restrictions={built.set} />
      )}
      {step === 3 && <LinkStatus link={link} />}

      {sendError && <p className="bad" role="alert">{sendError}</p>}
      {step === 3 && !onSend && (
        <p className="note">Sending is switched off here.</p>
      )}

      <div className="actions sticky">
        {step === 0
          ? <button type="button" className="secondary" onClick={onDone}>Cancel</button>
          : <button type="button" className="secondary" disabled={sending} onClick={() => setStep(step - 1)}>Back</button>}
        {step < 3
          ? <button type="button" disabled={!ready} onClick={() => setStep(step + 1)}>Next</button>
          : <button type="button" className="with-icon" disabled={!onSend || sending || !link?.ok} onClick={send}>{!sending && <SendIcon />}{sending ? 'Sending…' : 'Send'}</button>}
      </div>
    </main>
  );
}

/** The Identity Linker's answer on the review step: checking, every problem, or all clear. */
function LinkStatus({ link }: { link: LinkResult | null }) {
  if (!link) return <p className="note" role="status">Checking each person's account…</p>;
  if (!link.ok) {
    return (
      <ul className="bad" aria-label="Problems with the recipients">
        {link.problems.map((problem) => <li key={problem}>{problem}</li>)}
      </ul>
    );
  }
  return <p className="note ok-line"><CheckIcon /> Every person is a registered account with a usable key.</p>;
}
