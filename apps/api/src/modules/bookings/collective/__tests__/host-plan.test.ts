import { describe, expect, it } from 'vitest';

import { hostPlanOf } from '../host-plan';

describe('hostPlanOf', () => {
  it('keeps a one-host event on its owner', () => {
    expect(hostPlanOf({ ownerId: 'o', kind: 'ONE_ON_ONE', hosts: ['o'] })).toEqual({
      organizerId: 'o',
      coHostIds: [],
      lockIds: ['o'],
    });
  });

  it('makes the first host the organizer of a collective booking, the rest co-hosts', () => {
    expect(hostPlanOf({ ownerId: 'o', kind: 'COLLECTIVE', hosts: ['o', 'a', 'b'] })).toEqual({
      organizerId: 'o',
      coHostIds: ['a', 'b'],
      lockIds: ['o', 'a', 'b'],
    });
  });

  it('still locks the owner when the owner does not host', () => {
    expect(hostPlanOf({ ownerId: 'o', kind: 'COLLECTIVE', hosts: ['a', 'b'] })).toEqual({
      organizerId: 'a',
      coHostIds: ['b'],
      lockIds: ['o', 'a', 'b'],
    });
  });

  it("keeps a rescheduled booking's organizer", () => {
    expect(hostPlanOf({ ownerId: 'o', kind: 'COLLECTIVE', hosts: ['o', 'a'] }, 'a')).toEqual({
      organizerId: 'a',
      coHostIds: ['o'],
      lockIds: ['o', 'a'],
    });
  });
});
