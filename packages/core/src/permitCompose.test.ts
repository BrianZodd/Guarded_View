import { describe, expect, it } from 'vitest';
import { applyAnswer, composePermit, effectiveRestrictions, type PermitInForce } from './viewerMachine.ts';
import type { PermitResponse } from './protocol.ts';
import { RESTRICTION_TYPES, type Restriction, type RestrictionSet, type RestrictionType } from './restrictions.ts';

/*
 * Patent 734-750, claim 1 step 4, FR-25: the sender may answer one permit request several times. The
 * permit in force is the same function of the answers on the server (what it stores) and on the device
 * (what it applies when a push arrives), so a re-read of the package equals the live path.
 */

const ORIGINAL: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 3 }] };
const TIGHT: RestrictionSet = {
  version: 1,
  restrictions: [
    { type: 'NUM_VIEWERS', max: 1 },
    { type: 'ALLOWED_LOCATION', lat: 26.37, lon: -80.1, radiusM: 500 },
    { type: 'NO_EXT_RECORDING' },
  ],
};
const replace = (restrictions: RestrictionSet): PermitResponse => ({ decision: 'REPLACE', restrictions });
const remove = (...types: RestrictionType[]): PermitResponse => ({ decision: 'REMOVE', remove: types });
const DENY: PermitResponse = { decision: 'DENY' };

const typesOf = (set: RestrictionSet): RestrictionType[] => set.restrictions.map((r) => r.type);

describe('composePermit: the permit in force after the sender answers again', () => {
  it('FR-25: a REMOVE after a REPLACE removes from the replacement, so the location rule and max 1 stay', () => {
    const inForce = composePermit(replace(TIGHT), remove('NO_EXT_RECORDING'));
    const effective = effectiveRestrictions(ORIGINAL, inForce);
    expect(effective.restrictions).toEqual([TIGHT.restrictions[0], TIGHT.restrictions[1]]);
    expect(typesOf(effective)).not.toContain('NO_EXT_RECORDING');
  });

  it('FR-25: a DENY after a REPLACE leaves the replacement in force, so a reopen does not loosen it', () => {
    const previous = replace(TIGHT);
    expect(composePermit(previous, DENY)).toBe(previous);
  });

  it('FR-25: REMOVE [A] then REMOVE [B] removes both', () => {
    const inForce = composePermit(remove('NUM_VIEWERS'), remove('NO_EXT_DISPLAY'));
    expect(inForce).toEqual({ decision: 'REMOVE', remove: ['NUM_VIEWERS', 'NO_EXT_DISPLAY'] });
    const wide: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'NO_EXT_DISPLAY' }] };
    expect(effectiveRestrictions(wide, inForce).restrictions).toEqual([]);
  });

  it('FR-25: a DENY after an earlier REMOVE withdraws the removal, and the original set applies', () => {
    const inForce = composePermit(remove('NUM_VIEWERS'), DENY);
    expect(inForce).toEqual(DENY);
    expect(effectiveRestrictions(ORIGINAL, inForce)).toBe(ORIGINAL);
  });

  it('FR-25: a REPLACE is the permit in force whatever came before', () => {
    expect(composePermit(remove('NUM_VIEWERS'), replace(TIGHT))).toEqual(replace(TIGHT));
    expect(composePermit(replace(ORIGINAL), replace(TIGHT))).toEqual(replace(TIGHT));
    expect(composePermit(DENY, replace(TIGHT))).toEqual(replace(TIGHT));
    expect(composePermit(null, replace(TIGHT))).toEqual(replace(TIGHT));
  });

  it('FR-25: the first answer, or one after a DENY, is the permit as given', () => {
    expect(composePermit(null, remove('NUM_VIEWERS'))).toEqual(remove('NUM_VIEWERS'));
    expect(composePermit(DENY, remove('NUM_VIEWERS'))).toEqual(remove('NUM_VIEWERS'));
    expect(composePermit(null, DENY)).toEqual(DENY);
    expect(composePermit(DENY, DENY)).toEqual(DENY);
  });

  it('removing every restriction of a replacement leaves an empty set, which allows (DECISIONS 2026-09-13)', () => {
    const inForce = composePermit(replace(TIGHT), remove('NUM_VIEWERS', 'ALLOWED_LOCATION', 'NO_EXT_RECORDING'));
    expect(effectiveRestrictions(ORIGINAL, inForce).restrictions).toEqual([]);
  });

  it('does not change the answers it was given', () => {
    const previous = replace(TIGHT);
    const before = JSON.stringify(previous);
    composePermit(previous, remove('NO_EXT_RECORDING'));
    expect(JSON.stringify(previous)).toBe(before);
  });
});

/** A small seeded generator, so a failing sequence can be replayed from its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POOL: Restriction[] = [
  { type: 'NUM_VIEWERS', max: 1 },
  { type: 'MAX_VIEWERS', max: 2 },
  { type: 'ALLOWED_LOCATION', lat: 26.37, lon: -80.1, radiusM: 500 },
  { type: 'NO_EXT_RECORDING' },
  { type: 'NO_EXT_DISPLAY' },
  { type: 'RECORD_SA' },
];

function randomAnswer(next: () => number): PermitResponse {
  const pick = next();
  if (pick < 0.2) return DENY;
  const some = <T,>(items: readonly T[]): T[] => items.filter(() => next() < 0.4);
  if (pick < 0.6) return { decision: 'REMOVE', remove: some(RESTRICTION_TYPES) };
  return { decision: 'REPLACE', restrictions: { version: 1, restrictions: some(POOL) } };
}

describe('composePermit and applyAnswer: after any sequence of answers', () => {
  it('FR-25: the device that applies each push holds exactly what the server stores, and nothing the sender removed returns', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const next = rng(seed);
      let server: PermitResponse | null = null;
      let device: PermitInForce = { permit: null, seq: 0 };
      // The latest replacement, and what the sender removed after it.
      let replacement: RestrictionSet | null = null;
      let removedSince = new Set<RestrictionType>();
      for (let n = 1; n <= 8; n++) {
        const answer = randomAnswer(next);
        server = composePermit(server, answer);
        const outcome = applyAnswer(device, answer, n);
        if (outcome.kind !== 'applied') throw new Error(`seed ${seed}, answer ${n}: ${outcome.kind}`);
        device = outcome.inForce;
        expect(device.permit, `seed ${seed}, answer ${n}`).toEqual(server);

        if (answer.decision === 'REPLACE') { replacement = answer.restrictions; removedSince = new Set(); }
        if (answer.decision === 'REMOVE') for (const t of answer.remove) removedSince.add(t);
        if (replacement) {
          const floor = typesOf(replacement).filter((t) => !removedSince.has(t));
          const effective = typesOf(effectiveRestrictions(ORIGINAL, device.permit));
          // Never fewer restrictions than the latest replacement minus what was removed after it.
          for (const t of floor) expect(effective, `seed ${seed}, answer ${n}, ${t}`).toContain(t);
        }
      }
    }
  });

  it('FR-25: a reopen from the stored permit gives the same effective set as the live device did', () => {
    // The reproduction: original {NUM_VIEWERS max 3}; REPLACE to {max 1, location, no recording}; REMOVE [no recording].
    let server: PermitResponse | null = null;
    let device: PermitInForce = { permit: null, seq: 0 };
    [replace(TIGHT), remove('NO_EXT_RECORDING')].forEach((answer, i) => {
      server = composePermit(server, answer);
      const outcome = applyAnswer(device, answer, i + 1);
      if (outcome.kind === 'applied') device = outcome.inForce;
    });
    const live = effectiveRestrictions(ORIGINAL, device.permit);
    expect(effectiveRestrictions(ORIGINAL, server)).toEqual(live);
    expect(live.restrictions).toEqual([TIGHT.restrictions[0], TIGHT.restrictions[1]]);
  });
});

describe('applyAnswer: answers carry the server order, and an older one never lands over a newer one', () => {
  const start: PermitInForce = { permit: replace(TIGHT), seq: 4 };

  it('FR-24, FR-25: the next answer in order is applied on top of what is in force', () => {
    const outcome = applyAnswer(start, remove('NO_EXT_RECORDING'), 5);
    expect(outcome).toEqual({ kind: 'applied', inForce: { permit: composePermit(start.permit, remove('NO_EXT_RECORDING')), seq: 5 } });
  });

  it('FR-25: an answer that is not newer than the one in force is stale and changes nothing', () => {
    expect(applyAnswer(start, DENY, 4)).toEqual({ kind: 'stale' });
    expect(applyAnswer(start, remove('NUM_VIEWERS'), 2)).toEqual({ kind: 'stale' });
  });

  it('FR-25: an answer that skips one means the device missed a push, so it must read the package again', () => {
    expect(applyAnswer(start, remove('NUM_VIEWERS'), 7)).toEqual({ kind: 'gap' });
  });
});
