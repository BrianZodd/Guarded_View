import { describe, expect, it } from 'vitest';
import { describeRestriction } from './describe.ts';

/*
 * NFR-19: the plain-language sentences must say what the engine in evaluate.ts really enforces, no
 * more. The checks below pin the claims that were easy to overstate.
 */

describe('describeRestriction says what is enforced (NFR-19, FR-02)', () => {
  it('MAX_VIEWERS is a running total per recipient across every opening, not "while it is open"', () => {
    const text = describeRestriction({ type: 'MAX_VIEWERS', max: 3 });
    expect(text).toContain('in total');
    expect(text).toContain('all the times each recipient opens this');
    expect(text).not.toContain('while it is open');
  });

  it('ALLOW_PEOPLE and DENY_PEOPLE are by signed-in account plus one face, and say faces are not recognised', () => {
    const allow = describeRestriction({ type: 'ALLOW_PEOPLE', people: ['brian', 'fergie'] });
    expect(allow).toContain('signed-in accounts brian and fergie');
    expect(allow).toContain('exactly one face');
    expect(allow).toContain('not recognised');
    const deny = describeRestriction({ type: 'DENY_PEOPLE', people: ['brian'] });
    expect(deny).toContain('signed-in account brian');
    expect(deny).toContain('exactly one face');
    expect(deny).toContain('not recognised');
  });

  it('NO_EXT_DISPLAY promises only what the check can see, and says phones cannot check', () => {
    const text = describeRestriction({ type: 'NO_EXT_DISPLAY' });
    expect(text).toContain('built-in screen');
    expect(text).toContain('Phones cannot check this');
  });
});
