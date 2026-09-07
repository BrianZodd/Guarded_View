import { describe, expect, it } from 'vitest';
import { canonicalize, restrictionDigest } from './canonical.ts';
import type { RestrictionSet } from './restrictions.ts';

const a: RestrictionSet = {
  version: 1,
  restrictions: [
    { type: 'ALLOWED_LOCATION', radiusM: 250, lon: -80.1021, lat: 26.3712 },
    { type: 'ALLOW_PEOPLE', people: ['fergie', 'brian', 'fergie'] },
    { type: 'NUM_VIEWERS', max: 1 },
  ],
};

const b: RestrictionSet = {
  version: 1,
  restrictions: [
    { type: 'NUM_VIEWERS', max: 1 },
    { type: 'ALLOW_PEOPLE', people: ['brian', 'fergie'] },
    { type: 'ALLOWED_LOCATION', lat: 26.3712, lon: -80.1021, radiusM: 250 },
  ],
};

describe('canonicalize (FR-09 binding input)', () => {
  it('is order-independent in restrictions, keys and people', () => {
    expect(canonicalize(a)).toBe(canonicalize(b));
  });

  it('produces the exact frozen wire form', () => {
    expect(canonicalize(b)).toBe(
      '{"restrictions":[{"max":1,"type":"NUM_VIEWERS"},{"people":["brian","fergie"],"type":"ALLOW_PEOPLE"},{"lat":26.3712,"lon":-80.1021,"radiusM":250,"type":"ALLOWED_LOCATION"}],"version":1}',
    );
  });

  it('changes when any value changes', () => {
    const c: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 2 }] };
    const d: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
    expect(canonicalize(c)).not.toBe(canonicalize(d));
  });

  it('digest is sha256 hex of the canonical form and stable', async () => {
    const h1 = await restrictionDigest(a);
    const h2 = await restrictionDigest(b);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects an invalid set instead of canonicalizing garbage', () => {
    expect(() => canonicalize({ version: 1, restrictions: [] })).toThrow();
  });
});
