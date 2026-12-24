import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type CurrentGame, reconcile } from './reconcile.ts';
import type { Pairing, PairingState } from './store.ts';

const pairing = (state: PairingState, firstMoveDeadline: number | null): Pairing => ({
  id: 'pairing1',
  players: [
    { userId: 'alice', band: 'balanced', redrawUsed: false },
    { userId: 'bob', band: 'balanced', redrawUsed: false },
  ],
  clock: { initialSeconds: 600, incrementSeconds: 0 },
  state,
  draws: [{ positionId: '1', whiteId: 'alice', turn: 'white' }],
  firstMoveDeadline,
  createdAt: 0,
});
const started = (moves: number): CurrentGame => ({ status: 'started', moves });

test('the pairing follows its game, and a new first-move timer starts in full', () => {
  for (const [state, deadline, game, expected, newDeadline] of [
    // In step with time to run: nothing changes.
    ['revealed', 5000, started(0), 'revealed', 5000],
    ['playing', null, started(7), 'playing', null],
    // The deadline passed while the server was down.
    ['revealed', 500, started(0), 'revealed', 31_000],
    // Behind the game, and ahead of it (a move heard of but never saved).
    ['revealed', 5000, started(1), 'firstMoved', 31_000],
    ['firstMoved', 5000, started(2), 'playing', null],
    ['playing', null, started(1), 'firstMoved', 31_000],
    ['firstMoved', 5000, { status: 'aborted', moves: 1 }, 'aborted', null],
    ['firstMoved', 5000, undefined, 'aborted', null],
  ] as const) {
    const result = reconcile(pairing(state, deadline), game, { now: 1000, firstMoveMs: 30_000 });
    assert.deepEqual(
      [result.pairing.state, result.pairing.firstMoveDeadline],
      [expected, newDeadline],
      `${state} with ${JSON.stringify(game)}`,
    );
    assert.ok(result.effects.every(effect => effect.type !== 'countAbort'));
  }
});
