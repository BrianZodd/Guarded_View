import { describeRestriction, type RestrictionSet } from '@guarded-view/core';
import type { ComposeContent } from './ContentStep.tsx';
import { recipientWarnings } from './restrictionForm.ts';
import { LevelBadge } from './LevelBadge.tsx';

/**
 * Compose step 4 (WBS 10.2): the pre-send summary (FR-02). Every restriction is shown in the same
 * plain-language sentence the recipient will see (core's describeRestriction, NFR-19), so the sender
 * reviews exactly what will be enforced before anything leaves the device.
 */

interface PreSendSummaryProps {
  title: string;
  content: ComposeContent;
  recipients: string[];
  restrictions: RestrictionSet;
}

/** "Photo, 2.4 MB (beach.jpg)" or "Message, 120 characters". */
export function describeContent(content: ComposeContent): string {
  if (content.kind === 'text') return `Message, ${content.text.length} characters`;
  const mb = content.file.size / (1024 * 1024);
  const size = mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(content.file.size / 1024))} KB`;
  return `Photo, ${size} (${content.file.name})`;
}

export function PreSendSummary({ title, content, recipients, restrictions }: PreSendSummaryProps) {
  // Allowed-but-self-defeating choices, e.g. a recipient who is also on the "keep it from" list.
  const warnings = recipientWarnings(restrictions, recipients);

  return (
    <section className="card summary">
      <h2>Check and send</h2>
      <dl>
        <dt>Title</dt>
        <dd>{title.trim()}</dd>
        <dt>What</dt>
        <dd>{describeContent(content)}</dd>
        <dt>To</dt>
        <dd>{recipients.join(', ')}</dd>
        <dt>Protection</dt>
        <dd><LevelBadge set={restrictions} /></dd>
      </dl>

      <h3>Rules the recipient will see and their phone will enforce</h3>
      <ul className="restriction-summary">
        {restrictions.restrictions.map((r) => (
          <li key={r.type}>{describeRestriction(r)}</li>
        ))}
      </ul>

      {warnings.length > 0 && (
        <ul className="warnings">
          {warnings.map((w) => <li key={w} className="bad">{w}</li>)}
        </ul>
      )}
    </section>
  );
}
