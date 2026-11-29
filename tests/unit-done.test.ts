// "Done" read for units that have spent their turn (canvas.ts `isUnitDone`).
//
// Only the CURRENT player's moved+acted units count as done: the reducer only
// resets the incoming player's flags at END_TURN, so the other side's flags are
// stale leftovers from their last turn and must not grey their sprites.

import { describe, expect, it } from 'vitest';
import { isUnitDone } from '../src/renderer/canvas';
import { reduce } from '../src/engine/core/reducer';
import { makeState } from './test-helpers';

describe('isUnitDone', () => {
  const base = () =>
    makeState({
      width: 6,
      height: 3,
      defaultTerrain: 'plain',
      hqs: [
        { owner: 0, pos: { x: 0, y: 0 } },
        { owner: 1, pos: { x: 5, y: 2 } },
      ],
      units: [
        { type: 'infantry', owner: 0, pos: { x: 1, y: 1 } },
        { type: 'infantry', owner: 1, pos: { x: 4, y: 1 } },
      ],
    });

  it('is false for a fresh unit and true once it has waited', () => {
    let state = base();
    const mine = Object.values(state.units).find((u) => u.owner === 0)!;
    expect(isUnitDone(state, mine)).toBe(false);
    state = reduce(state, { type: 'WAIT', unitId: mine.id });
    expect(isUnitDone(state, state.units[mine.id]!)).toBe(true);
  });

  it("never marks the other side's units, even with stale acted flags", () => {
    let state = base();
    const mine = Object.values(state.units).find((u) => u.owner === 0)!;
    state = reduce(state, { type: 'WAIT', unitId: mine.id });
    state = reduce(state, { type: 'END_TURN' });
    // Player 0's infantry still carries hasMoved/hasActed from its turn…
    const stale = state.units[mine.id]!;
    expect(stale.hasMoved && stale.hasActed).toBe(true);
    // …but it is Cobalt's turn now, so it doesn't read as done.
    expect(isUnitDone(state, stale)).toBe(false);
  });
});
