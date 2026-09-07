/**
 * The nine viewing restriction types, traced to US 11,055,437 B2 col. 5 items (1)-(9) and to the
 * ED1 design document. Identifiers are frozen: renaming one breaks traceability in the progress
 * reports and the M5 test record. (FR-11, NFR-04)
 */
export const RESTRICTION_TYPES = [
  'NUM_VIEWERS',
  'MAX_VIEWERS',
  'ALLOW_PEOPLE',
  'DENY_PEOPLE',
  'VIEW_TOGETHER',
  'ALLOWED_LOCATION',
  'NO_EXT_RECORDING',
  'NO_EXT_DISPLAY',
  'RECORD_SA',
] as const;

export type RestrictionType = (typeof RESTRICTION_TYPES)[number];

/** Patent (1): number of people who may view at one time. Satisfied when faces <= max (claim 4). */
export interface NumViewers {
  type: 'NUM_VIEWERS';
  max: number;
}
/** Patent (2): maximum number of people who may view over the whole session (running total). */
export interface MaxViewers {
  type: 'MAX_VIEWERS';
  max: number;
}
/** Patent (3): only these people. `people` are account identifiers (patent col. 5 l. 40: email, numeric id). */
export interface AllowPeople {
  type: 'ALLOW_PEOPLE';
  people: string[];
}
/** Patent (4): these people must not view. */
export interface DenyPeople {
  type: 'DENY_PEOPLE';
  people: string[];
}
/** Patent (5): this set must all be present in one capture (claim 7). Deferred: needs face recognition. */
export interface ViewTogether {
  type: 'VIEW_TOGETHER';
  people: string[];
}
/** Patent (6): only inside this circle. Degrees WGS84, radius in metres (claim 8). */
export interface AllowedLocation {
  type: 'ALLOWED_LOCATION';
  lat: number;
  lon: number;
  radiusM: number;
}
/** Patent (7): no external recording. Advisory: authored, bound, shown, not detected (SRS 1.2). */
export interface NoExtRecording {
  type: 'NO_EXT_RECORDING';
}
/** Patent (8): no external display or projection (claim 10). Window Management API. */
export interface NoExtDisplay {
  type: 'NO_EXT_DISPLAY';
}
/** Patent (9): record situational awareness while viewing (claim 11). The one case raw frames are kept. */
export interface RecordSa {
  type: 'RECORD_SA';
}

export type Restriction =
  | NumViewers
  | MaxViewers
  | AllowPeople
  | DenyPeople
  | ViewTogether
  | AllowedLocation
  | NoExtRecording
  | NoExtDisplay
  | RecordSa;

export interface RestrictionSet {
  /** Schema version of this structure. Bump only with a migration in canonical.ts. */
  version: 1;
  restrictions: Restriction[];
}

export class RestrictionValidationError extends Error {
  readonly path: string;
  constructor(message: string, path: string) {
    super(`${path}: ${message}`);
    this.name = 'RestrictionValidationError';
    this.path = path;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function requirePositiveInt(v: unknown, path: string, max = 1000): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) {
    throw new RestrictionValidationError(`expected an integer in 1..${max}`, path);
  }
  return v;
}

function requirePeople(v: unknown, path: string): string[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 100) {
    throw new RestrictionValidationError('expected a non-empty list of up to 100 identifiers', path);
  }
  const out = v.map((p, i) => {
    if (typeof p !== 'string' || p.trim() === '' || p.length > 200) {
      throw new RestrictionValidationError('expected a non-empty identifier string', `${path}[${i}]`);
    }
    return p;
  });
  return [...new Set(out)].sort();
}

function requireFinite(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new RestrictionValidationError(`expected a number in ${min}..${max}`, path);
  }
  return v;
}

/**
 * Validates untrusted input into a Restriction. Every field is checked; unknown fields are dropped.
 * Called on both ends so the sender and the recipient agree on exactly what a restriction is.
 */
export function parseRestriction(input: unknown, path = 'restriction'): Restriction {
  if (!isRecord(input)) throw new RestrictionValidationError('expected an object', path);
  const type = input['type'];
  switch (type) {
    case 'NUM_VIEWERS':
      return { type, max: requirePositiveInt(input['max'], `${path}.max`) };
    case 'MAX_VIEWERS':
      return { type, max: requirePositiveInt(input['max'], `${path}.max`) };
    case 'ALLOW_PEOPLE':
      return { type, people: requirePeople(input['people'], `${path}.people`) };
    case 'DENY_PEOPLE':
      return { type, people: requirePeople(input['people'], `${path}.people`) };
    case 'VIEW_TOGETHER':
      return { type, people: requirePeople(input['people'], `${path}.people`) };
    case 'ALLOWED_LOCATION':
      return {
        type,
        lat: requireFinite(input['lat'], `${path}.lat`, -90, 90),
        lon: requireFinite(input['lon'], `${path}.lon`, -180, 180),
        radiusM: requireFinite(input['radiusM'], `${path}.radiusM`, 1, 100_000),
      };
    case 'NO_EXT_RECORDING':
    case 'NO_EXT_DISPLAY':
    case 'RECORD_SA':
      return { type };
    default:
      throw new RestrictionValidationError(`unknown restriction type ${JSON.stringify(type)}`, `${path}.type`);
  }
}

/** Validates an untrusted RestrictionSet. At most one restriction of each type is allowed. */
export function parseRestrictionSet(input: unknown): RestrictionSet {
  if (!isRecord(input)) throw new RestrictionValidationError('expected an object', 'restrictionSet');
  if (input['version'] !== 1) throw new RestrictionValidationError('unsupported version', 'restrictionSet.version');
  const raw = input['restrictions'];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new RestrictionValidationError('expected at least one restriction', 'restrictionSet.restrictions');
  }
  const restrictions = raw.map((r, i) => parseRestriction(r, `restrictionSet.restrictions[${i}]`));
  const seen = new Set<RestrictionType>();
  for (const r of restrictions) {
    if (seen.has(r.type)) {
      throw new RestrictionValidationError(`duplicate restriction ${r.type}`, 'restrictionSet.restrictions');
    }
    seen.add(r.type);
  }
  return { version: 1, restrictions };
}

export function hasRestriction<T extends RestrictionType>(
  set: RestrictionSet,
  type: T,
): Extract<Restriction, { type: T }> | undefined {
  return set.restrictions.find((r): r is Extract<Restriction, { type: T }> => r.type === type);
}
