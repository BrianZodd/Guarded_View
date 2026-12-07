import type { RestrictionSet } from '@guarded-view/core';
import { LevelShield } from './icons.tsx';
import { levelOfSet, securityLevel } from './securityLevels.ts';

/** "Sensitive" with its shield, or "Custom" for a set that is not one of the three levels. */
export function LevelBadge({ set }: { set: RestrictionSet }) {
  const id = levelOfSet(set);
  const level = id ? securityLevel(id) : null;
  return (
    <span className={`level-badge level-${id ?? 'custom'}`}>
      <LevelShield rank={level?.rank ?? 0} size={16} />
      {level ? level.name : 'Custom'}
    </span>
  );
}
