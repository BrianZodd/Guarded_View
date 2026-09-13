import { describe, expect, it } from 'vitest';
import { effectiveRestrictions, reduceViewer } from './viewerMachine.ts';
import { evaluate } from './evaluate.ts';
import { ScriptedAssessor, assessmentWithFaces } from './fakes.ts';
import type { AccessDecision, EvaluationContext, ViewerEvent, ViewerState } from './decision.ts';
import type { PermitResponse } from './protocol.ts';
import type { RestrictionSet } from './restrictions.ts';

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
  return { viewerId: 'bob@example.com', sessionMaxFaces: 0, online: true, faceScoreThreshold: 0.5 };
}

const REQ = { needLocation: false, needDisplay: false, keepFrame: false };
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
