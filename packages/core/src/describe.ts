import type { Restriction } from './restrictions.ts';

/**
 * Plain-language text for each restriction, for the sender's summary (FR-02) and the recipient's
 * refusal reasons (FR-01, NFR-19). No technical vocabulary. The engine never writes English; this
 * table is the only place it lives.
 */
export function describeRestriction(r: Restriction): string {
  switch (r.type) {
    case 'NUM_VIEWERS':
      return r.max === 1
        ? 'Only you may be in front of the screen.'
        : `No more than ${r.max} people may be in front of the screen.`;
    case 'MAX_VIEWERS':
      return `No more than ${r.max} people may see this in total while it is open.`;
    case 'ALLOW_PEOPLE':
      return `Only ${listPeople(r.people)} may open this, and only alone.`;
    case 'DENY_PEOPLE':
      return `${listPeople(r.people)} must not be able to see this.`;
    case 'VIEW_TOGETHER':
      return `${listPeople(r.people)} must all be present together.`;
    case 'ALLOWED_LOCATION':
      return `This can only be opened within ${formatDistance(r.radiusM)} of the place the sender chose.`;
    case 'NO_EXT_RECORDING':
      return 'No other phone may be in view of the camera while this is open.';
    case 'NO_EXT_DISPLAY':
      return 'This cannot be shown on a second screen or projector.';
    case 'RECORD_SA':
      return 'A picture of your surroundings may be kept and shown to the sender if you ask them to unlock it.';
  }
}

/**
 * Why a restriction is currently blocking the content, in the recipient's terms. `reason` is one of
 * the machine codes emitted by the evaluation engine (see decision.ts, VerdictReason).
 */
export function describeUnmet(r: Restriction, reason: string): string {
  switch (reason) {
    case 'CAMERA_DENIED':
      return 'Camera permission is needed to check your surroundings.';
    case 'CAMERA_UNAVAILABLE':
      return 'The camera is not available, so your surroundings cannot be checked.';
    case 'NO_FACE':
      return 'We cannot see you. Face the camera and make sure it is not covered.';
    case 'TOO_MANY_FACES':
      return 'Someone else can see the screen.';
    case 'VIEWER_LIMIT_REACHED':
      return 'As many people as the sender allowed have already seen this.';
    case 'RECORDING_DEVICE':
      return 'Another phone can be seen near the screen. Put it away to view this.';
    case 'RECORDING_CHECK_UNAVAILABLE':
      return 'We cannot check for other phones near the screen right now.';
    case 'NOT_ALLOWED_PERSON':
      return 'This was not sent to you.';
    case 'DENIED_PERSON':
      return 'The sender asked that you not see this.';
    case 'LOCATION_DENIED':
      return 'Location permission is needed to check where you are.';
    case 'LOCATION_UNAVAILABLE':
      return 'Your location cannot be determined right now.';
    case 'WRONG_LOCATION':
      return 'You are not in the place the sender allowed.';
    case 'EXTERNAL_DISPLAY':
      return 'Disconnect the second screen to view this.';
    case 'DISPLAY_UNKNOWN':
      return 'This device cannot confirm that no second screen or projector is connected.';
    case 'CONSENT_REFUSED':
      return 'You declined to let the sender see your surroundings.';
    case 'NOT_IMPLEMENTED':
      return 'This kind of restriction cannot be checked yet.';
    case 'OFFLINE':
      return 'A connection is needed to check this restriction.';
    default:
      return describeRestriction(r);
  }
}

function listPeople(people: string[]): string {
  if (people.length === 1) return people[0] ?? '';
  if (people.length === 2) return `${people[0]} and ${people[1]}`;
  return `${people.slice(0, -1).join(', ')} and ${people[people.length - 1]}`;
}

function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}
