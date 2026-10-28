import type { SituationalAssessment } from './assessment.ts';
import { evaluateAccess, type AccessDecision, type EvaluationContext } from './decision.ts';
import { parseRestrictionSet, type RestrictionSet } from './restrictions.ts';

export interface KeyReleaseResult {
  decision: AccessDecision;
  key: CryptoKey | null;
}

/**
 * Local SS3-to-SS1 gate (M9, FR-20, FR-21). The provider must authenticate the account and
 * return its non-extractable content key. No caller-supplied decision can bypass assessment.
 * Each new assessment or conceal invalidates pending releases; no key is retained here.
 */
export function createKeyReleaseGate(acquireKey: () => Promise<CryptoKey>) {
  let generation = 0;
  return {
    conceal(): void {
      generation += 1;
    },
    async assessAndRelease(
      set: RestrictionSet,
      assessment: SituationalAssessment,
      context: EvaluationContext,
    ): Promise<KeyReleaseResult> {
      const ticket = ++generation;
      const decision = evaluateAccess(parseRestrictionSet(set), assessment, context);
      if (!decision.allow) return { decision, key: null };
      const key = await acquireKey();
      // A newer refusal or Stop can arrive while SS1 is obtaining the key (FR-23).
      if (ticket !== generation) return { decision, key: null };
      if (key.extractable || key.algorithm.name !== 'AES-GCM' || !key.usages.includes('decrypt')) {
        throw new Error('Expected a non-extractable AES-GCM decryption key');
      }
      return { decision, key };
    },
  };
}
