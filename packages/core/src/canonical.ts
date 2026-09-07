import { RESTRICTION_TYPES, parseRestrictionSet, type RestrictionSet } from './restrictions.ts';

/**
 * Deterministic serialization of a RestrictionSet. Both devices must produce byte-identical output
 * for the same set, because these bytes become the AES-GCM additional authenticated data that binds
 * the restrictions to the ciphertext (FR-09). Rules: keys sorted, people lists sorted and deduped,
 * restrictions sorted in RESTRICTION_TYPES order, no whitespace. JSON number formatting is specified
 * by ECMA-262 and identical across engines, so floats need no extra handling.
 */
export function canonicalize(set: RestrictionSet): string {
  const valid = parseRestrictionSet(set);
  const order = new Map<string, number>(RESTRICTION_TYPES.map((t, i) => [t, i]));
  const restrictions = [...valid.restrictions].sort(
    (a, b) => (order.get(a.type) ?? 99) - (order.get(b.type) ?? 99),
  );
  return stableStringify({ version: 1, restrictions });
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 of the canonical form, lowercase hex. For audit records and server-side reference. */
export async function restrictionDigest(set: RestrictionSet): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalize(set));
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
