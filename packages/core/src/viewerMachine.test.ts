import { describe, expect, it } from 'vitest';
import { effectiveRestrictions, isNewRefusal, reduceViewer } from './viewerMachine.ts';
import { evaluate } from './evaluate.ts';
import { ScriptedAssessor, assessmentWithFaces } from './fakes.ts';
import type { AccessDecision, EvaluationContext, ViewerEvent, ViewerState } from './decision.ts';
import type { PermitResponse } from './protocol.ts';
import type { RestrictionSet, RestrictionType } from './restrictions.ts';

const decision = (allow: boolean): AccessDecision => ({
  at: 0,
  allow,
  verdicts: [],
  unmet: allow ? [] : ['NUM_VIEWERS'],
  latencyMs: 0,
});

const EVENTS = {
  'DECISION(allow)': { kind: 'DECISION', decision: decision(true) },
  'DECISION(!allow)': { kind: 'DECISION', decision: decision(false) },
  PERMIT_REQUESTED: { kind: 'PERMIT_REQUESTED' },
  PERMIT_GRANTED: { kind: 'PERMIT_GRANTED', removed: ['NUM_VIEWERS'] },
  PERMIT_DENIED: { kind: 'PERMIT_DENIED' },
  REVOKED: { kind: 'REVOKED' },
  CLOSE: { kind: 'CLOSE' },
} satisfies Record<string, ViewerEvent>;

type EventName = keyof typeof EVENTS;
const EVENT_NAMES = Object.keys(EVENTS) as EventName[];
const STATES: ViewerState[] = ['CONCEALED', 'VISIBLE', 'AWAITING_SOURCE_PERMIT', 'REVOKED', 'CLOSED'];

describe('reduceViewer: the transition table (proposal Fig. 4, patent Figs. 7B/7C)', () => {
  it.each<[string, ViewerState, EventName, ViewerState]>([
    ['FR-20, Fig. 4 step 420', 'CONCEALED', 'DECISION(allow)', 'VISIBLE'],
    ['FR-20, FR-21', 'CONCEALED', 'DECISION(!allow)', 'CONCEALED'],
    ['patent 728', 'CONCEALED', 'PERMIT_REQUESTED', 'AWAITING_SOURCE_PERMIT'],
    ['FR-23, Fig. 4 step 428', 'VISIBLE', 'DECISION(!allow)', 'CONCEALED'],
    ['FR-20, Fig. 4 steps 424-426', 'VISIBLE', 'DECISION(allow)', 'VISIBLE'],
    ['patent 738, next tick evaluates the effective set', 'AWAITING_SOURCE_PERMIT', 'PERMIT_GRANTED', 'CONCEALED'],
    ['patent 744-746', 'AWAITING_SOURCE_PERMIT', 'PERMIT_DENIED', 'CONCEALED'],
    ['FR-20, situation changed while waiting', 'AWAITING_SOURCE_PERMIT', 'DECISION(allow)', 'VISIBLE'],
    ['FR-21, still waiting on the source', 'AWAITING_SOURCE_PERMIT', 'DECISION(!allow)', 'AWAITING_SOURCE_PERMIT'],
    ['FR-24', 'CONCEALED', 'REVOKED', 'REVOKED'],
    ['FR-24, FR-23', 'VISIBLE', 'REVOKED', 'REVOKED'],
    ['FR-24', 'AWAITING_SOURCE_PERMIT', 'REVOKED', 'REVOKED'],
    ['close', 'CONCEALED', 'CLOSE', 'CLOSED'],
    ['close', 'VISIBLE', 'CLOSE', 'CLOSED'],
    ['close', 'AWAITING_SOURCE_PERMIT', 'CLOSE', 'CLOSED'],
  ])('%s: %s + %s -> %s', (_req, from, event, to) => {
    expect(reduceViewer(from, EVENTS[event])).toBe(to);
  });

  it.each<[ViewerState, EventName]>([
    ['CONCEALED', 'PERMIT_GRANTED'],
    ['CONCEALED', 'PERMIT_DENIED'],
    ['VISIBLE', 'PERMIT_REQUESTED'],
    ['VISIBLE', 'PERMIT_GRANTED'],
    ['VISIBLE', 'PERMIT_DENIED'],
    ['AWAITING_SOURCE_PERMIT', 'PERMIT_REQUESTED'],
  ])('FR-21: an event with no row in the table leaves %s unchanged (%s)', (from, event) => {
    expect(reduceViewer(from, EVENTS[event])).toBe(from);
  });

  it('FR-24: REVOKED absorbs everything', () => {
    for (const name of EVENT_NAMES) expect(reduceViewer('REVOKED', EVENTS[name])).toBe('REVOKED');
  });

  it('CLOSED absorbs everything', () => {
    for (const name of EVENT_NAMES) expect(reduceViewer('CLOSED', EVENTS[name])).toBe('CLOSED');
  });

  it('FR-20: VISIBLE is reachable only through an allowing decision', () => {
    for (const from of STATES) {
      for (const name of EVENT_NAMES) {
        if (from !== 'VISIBLE' && reduceViewer(from, EVENTS[name]) === 'VISIBLE') expect(name).toBe('DECISION(allow)');
      }
    }
  });

  it('FR-23: a disallowing decision never leaves or produces VISIBLE', () => {
    for (const from of STATES) expect(reduceViewer(from, EVENTS['DECISION(!allow)'])).not.toBe('VISIBLE');
  });
});

describe('effectiveRestrictions: the set evaluated after the sender answers', () => {
  const ORIGINAL: RestrictionSet = {
    version: 1,
    restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'NO_EXT_DISPLAY' }, { type: 'NO_EXT_RECORDING' }],
  };

  it('no permit and a DENY both leave the original set (patent 734, 744)', () => {
    expect(effectiveRestrictions(ORIGINAL, null)).toBe(ORIGINAL);
    expect(effectiveRestrictions(ORIGINAL, { decision: 'DENY' })).toBe(ORIGINAL);
  });

  it('REMOVE drops exactly the named types and keeps the rest in order (patent 738)', () => {
    expect(effectiveRestrictions(ORIGINAL, { decision: 'REMOVE', remove: ['NO_EXT_DISPLAY'] })).toEqual({
      version: 1,
      restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'NO_EXT_RECORDING' }],
    });
  });

  it('REMOVE of a type not in the set changes nothing', () => {
    expect(effectiveRestrictions(ORIGINAL, { decision: 'REMOVE', remove: ['ALLOWED_LOCATION'] })).toEqual(ORIGINAL);
  });

  it('claim 1 step 5(ii), patent 736: REMOVE of every restriction leaves an empty set that allows display', () => {
    const all: PermitResponse = { decision: 'REMOVE', remove: ['NUM_VIEWERS', 'NO_EXT_DISPLAY', 'NO_EXT_RECORDING'] };
    const effective = effectiveRestrictions(ORIGINAL, all);
    expect(effective).toEqual({ version: 1, restrictions: [] });
    expect(evaluate(effective, assessmentWithFaces(3), ctx(), 0, 0).allow).toBe(true);
  });

  it('REPLACE swaps in the new set (patent 750)', () => {
    const replacement: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 2 }] };
    expect(effectiveRestrictions(ORIGINAL, { decision: 'REPLACE', restrictions: replacement })).toBe(replacement);
  });

  it('never mutates the original set, which the AAD still binds (FR-09)', () => {
    const before = JSON.stringify(ORIGINAL);
    effectiveRestrictions(ORIGINAL, { decision: 'REMOVE', remove: ['NUM_VIEWERS', 'NO_EXT_DISPLAY', 'NO_EXT_RECORDING'] });
    effectiveRestrictions(ORIGINAL, { decision: 'REMOVE', remove: ['NO_EXT_DISPLAY'] });
    expect(JSON.stringify(ORIGINAL)).toBe(before);
  });
});

function ctx(): EvaluationContext {
  return { viewerId: 'bob@example.com', viewerTally: { total: 0, lastCount: 0 }, online: true, faceScoreThreshold: 0.5, objectScoreThreshold: 0.5 };
}

const REQ = { needLocation: false, needDisplay: false, needObjects: false, keepFrame: false };
const ONLY_YOU: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };

describe('engine and machine together', () => {
  it('M3 SS3 demo (FR-20, FR-23, NFR-14): faces 1, 1, 2, 1 -> CONCEALED → VISIBLE → VISIBLE → CONCEALED → VISIBLE', async () => {
    const faces = assessmentWithFaces;
    const assessor = new ScriptedAssessor([faces(1), faces(1), faces(2), faces(1)]);
    let state: ViewerState = 'CONCEALED';
    const trace: ViewerState[] = [state];
    for (let tick = 0; tick < 4; tick += 1) {
      const sa = await assessor.assess(REQ);
      state = reduceViewer(state, { kind: 'DECISION', decision: evaluate(ONLY_YOU, sa, ctx(), 0, 0) });
      trace.push(state);
    }
    expect(trace.join(' → ')).toBe('CONCEALED → VISIBLE → VISIBLE → CONCEALED → VISIBLE');
  });

  it('claim 1 step 4, patent 724-736: a permit that removes the unmet restriction leads to display on the next tick', () => {
    const twoFaces = assessmentWithFaces(2);
    let permit: PermitResponse | null = null;
    const tick = (s: ViewerState) =>
      reduceViewer(s, { kind: 'DECISION', decision: evaluate(effectiveRestrictions(ONLY_YOU, permit), twoFaces, ctx(), 0, 0) });

    let state = tick('CONCEALED');
    expect(state).toBe('CONCEALED');
    state = reduceViewer(state, { kind: 'PERMIT_REQUESTED' });
    state = tick(state);
    expect(state).toBe('AWAITING_SOURCE_PERMIT');

    permit = { decision: 'REMOVE', remove: ['NUM_VIEWERS'] };
    state = reduceViewer(state, { kind: 'PERMIT_GRANTED', removed: ['NUM_VIEWERS'] });
    expect(state).toBe('CONCEALED');
    expect(tick(state)).toBe('VISIBLE');
  });

  it('patent 734, 744-746: a denied permit stays concealed on the next tick', () => {
    const twoFaces = assessmentWithFaces(2);
    const permit: PermitResponse = { decision: 'DENY' };
    let state = reduceViewer('CONCEALED', { kind: 'PERMIT_REQUESTED' });
    state = reduceViewer(state, { kind: 'PERMIT_DENIED' });
    const d = evaluate(effectiveRestrictions(ONLY_YOU, permit), twoFaces, ctx(), 0, 0);
    expect(reduceViewer(state, { kind: 'DECISION', decision: d })).toBe('CONCEALED');
  });

  it('patent 750-754: a REPLACE permit is evaluated as the new set', () => {
    const permit: PermitResponse = { decision: 'REPLACE', restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 2 }] } };
    const set = effectiveRestrictions(ONLY_YOU, permit);
    expect(reduceViewer('CONCEALED', { kind: 'DECISION', decision: evaluate(set, assessmentWithFaces(2), ctx(), 0, 0) })).toBe('VISIBLE');
    expect(reduceViewer('VISIBLE', { kind: 'DECISION', decision: evaluate(set, assessmentWithFaces(3), ctx(), 0, 0) })).toBe('CONCEALED');
  });
});

describe('isNewRefusal: patent Fig. 7B 724 → 726 → 728 run automatically, once per refusal', () => {
  const refused = (...unmet: RestrictionType[]): AccessDecision => ({ at: 0, allow: false, verdicts: [], unmet, latencyMs: 0 });

  it('claim 1 step 4: the first refused decision of a session is a new refusal', () => {
    expect(isNewRefusal('CONCEALED', refused('NUM_VIEWERS'), null)).toBe(true);
  });

  it('an allowing decision, or any state but CONCEALED, never sends a request', () => {
    expect(isNewRefusal('VISIBLE', decision(true), null)).toBe(false);
    for (const s of ['VISIBLE', 'AWAITING_SOURCE_PERMIT', 'REVOKED', 'CLOSED'] as const) {
      expect(isNewRefusal(s, refused('NUM_VIEWERS'), null)).toBe(false);
    }
  });

  it('patent 748: the same unmet set already sent is not sent again', () => {
    expect(isNewRefusal('CONCEALED', refused('NUM_VIEWERS', 'NO_EXT_DISPLAY'), ['NUM_VIEWERS', 'NO_EXT_DISPLAY'])).toBe(false);
  });

  it('patent 724: a different unmet set is a new refusal because the situation changed', () => {
    expect(isNewRefusal('CONCEALED', refused('NUM_VIEWERS'), ['NO_EXT_DISPLAY'])).toBe(true);
    expect(isNewRefusal('CONCEALED', refused('NUM_VIEWERS', 'NO_EXT_DISPLAY'), ['NUM_VIEWERS'])).toBe(true);
  });

  it('FR-25, claim 1 steps 4-5: a whole session requests on each new refusal and displays after removal', () => {
    // Mirrors the hook's rules: send on a new refusal; forget what was sent once content shows or a
    // permit is granted; keep it after a denial.
    let state: ViewerState = 'CONCEALED';
    let permit: PermitResponse | null = null;
    let lastSent: RestrictionType[] | null = null;
    const sent: RestrictionType[][] = [];
    const tick = (faces: number) => {
      const d = evaluate(effectiveRestrictions(ONLY_YOU, permit), assessmentWithFaces(faces), ctx(), 0, 0);
      state = reduceViewer(state, { kind: 'DECISION', decision: d });
      if (state === 'VISIBLE') lastSent = null;
      if (isNewRefusal(state, d, lastSent)) {
        sent.push(d.unmet);
        lastSent = d.unmet;
        state = reduceViewer(state, { kind: 'PERMIT_REQUESTED' });
      }
    };

    tick(2);
    expect([state, sent.length]).toEqual(['AWAITING_SOURCE_PERMIT', 1]);
    tick(2);
    expect(sent).toHaveLength(1);

    state = reduceViewer(state, { kind: 'PERMIT_DENIED' });
    tick(2);
    expect([state, sent.length]).toEqual(['CONCEALED', 1]);

    tick(1);
    expect(state).toBe('VISIBLE');
    tick(2);
    expect([state, sent.length]).toEqual(['AWAITING_SOURCE_PERMIT', 2]);

    permit = { decision: 'REMOVE', remove: ['NUM_VIEWERS'] };
    state = reduceViewer(state, { kind: 'PERMIT_GRANTED', removed: ['NUM_VIEWERS'] });
    lastSent = null;
    tick(2);
    expect([state, sent.length]).toEqual(['VISIBLE', 2]);
  });
});
