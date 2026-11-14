import type { AuditEntry, AuditKind } from '@guarded-view/core';
import { LABELS } from './RestrictionBuilder.tsx';
import type { AuthorableType } from './restrictionForm.ts';

/** The sender's name for a restriction type; VIEW_TOGETHER is not authorable, so it has no switch label. */
export function typeLabel(type: string): string {
  return LABELS[type as AuthorableType]?.label ?? (type === 'VIEW_TOGETHER' ? 'Only view together' : type);
}

const KIND_WORDS: Record<AuditKind, string> = {
  KEY_RELEASED: 'Opened',
  KEY_REFUSED: 'Open refused',
  REFUSED: 'Kept concealed',
  CONCEALED: 'Concealed',
  DISPLAYED: 'Shown',
  PERMIT_REQUEST: 'Asked the sender to unlock',
  PERMIT_RESPONSE: 'Sender answered',
  REVOKED: 'Withdrawn',
  VIEWERS: 'Viewer total rose',
};

export const auditKindWords = (kind: string): string => KIND_WORDS[kind as AuditKind] ?? kind;

const types = (value: unknown): string =>
  Array.isArray(value) && value.length > 0 ? value.map((t) => typeLabel(String(t))).join(', ') : 'nothing';

/** One audit row's detail in plain words (FR-17). Never prints anything it does not recognise. */
export function auditDetail(entry: AuditEntry): string {
  const d = entry.detail;
  switch (entry.kind) {
    case 'KEY_REFUSED':
      return d['reason'] === 'REVOKED' ? 'The package had been withdrawn.' : d['reason'] === 'NOT_RECIPIENT' ? 'It was not sent to this account.' : 'The package was not found.';
    case 'REFUSED':
    case 'CONCEALED':
      return `Not satisfied: ${types(d['unmet'])}.`;
    case 'PERMIT_REQUEST':
      return `Not satisfied: ${types(d['unmet'])}.`;
    case 'VIEWERS':
      return typeof d['total'] === 'number' ? `${d['total']} people in total.` : '';
    case 'PERMIT_RESPONSE': {
      const who = typeof d['viewerId'] === 'string' ? ` for ${d['viewerId']}` : '';
      if (d['decision'] === 'DENY') return `Kept locked${who}.`;
      if (d['decision'] === 'REMOVE') return `Removed ${types(d['remove'])}${who}.`;
      if (d['decision'] === 'REPLACE') return `Replaced the restrictions${who}.`;
      return '';
    }
    default:
      return '';
  }
}
