import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { Pairing } from './store.ts';
import { type Context, type PairingEvent, startPairing, transition } from './transition.ts';

const at = (now: number, aborts: Record<string, number> = {}): Context => ({
  now,
  firstMoveMs: 30_000,
  consecutiveAborts: new Map(Object.entries(aborts)),
});
const FIRST = { positionId: '1', whiteId: 'alice' };
const SECOND = { positionId: '2', whiteId: 'bob' };
const THIRD = { positionId: '3', whiteId: 'alice' };

const start = startPairing(
  {
    id: 'pairing1',
    players: [
      { userId: 'alice', band: 'balanced' },
      { userId: 'bob', band: 'balanced' },
    ],
    clock: { initialSeconds: 600, incrementSeconds: 0 },
    draw: FIRST,
  },
  at(0),
).pairing;

const move = (userId: string, draw = 1): PairingEvent => ({ type: 'firstMove', userId, draw });
const abort = (userId: string, draw: number, next = SECOND): PairingEvent => ({
  type: 'abort',
  userId,
  draw,
  next,
});

const apply = (pairing: Pairing, event: PairingEvent, context = at(1000)) => {
  const result = transition(pairing, event, context);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  return result;
};
const refusal = (pairing: Pairing, event: PairingEvent, context = at(1000)) => {
  const result = transition(pairing, event, context);
  return result.ok ? undefined : result.reason;
};
const types = (result: { effects: readonly { type: string }[] }) => result.effects.map(effect => effect.type);

describe('the pairing state machine', () => {
  test('both first moves start the clocks, and a finished game resets both counters', () => {
    const white = apply(start, move('alice'), at(5000)).pairing;
    assert.equal(white.state, 'whiteMoved');
    assert.equal(white.firstMoveDeadline, 35_000);
    const playing = apply(white, move('bob'), at(9000));
    assert.equal(playing.pairing.state, 'playing');
    assert.deepEqual(types(playing), ['startClocks']);
    const finished = apply(playing.pairing, { type: 'gameFinished' });
    assert.equal(finished.pairing.state, 'finished');
    assert.deepEqual(types(finished), ['resetAborts', 'returnToLobby']);
  });

  test('a first abort redraws, without counting, and restarts the timer', () => {
    const redrawn = apply(start, abort('bob', 1), at(4000));
    assert.equal(redrawn.pairing.state, 'revealed');
    assert.deepEqual(redrawn.pairing.draws, [FIRST, SECOND]);
    assert.equal(redrawn.pairing.firstMoveDeadline, 34_000);
    assert.equal(redrawn.pairing.players[1].redrawUsed, true);
    assert.deepEqual(types(redrawn), ['abortGame', 'startGame']);
  });

  test('a second abort by the same player ends the pairing and counts against them', () => {
    const redrawn = apply(start, abort('alice', 1)).pairing;
    const ended = apply(redrawn, abort('alice', 2, THIRD));
    assert.equal(ended.pairing.state, 'aborted');
    assert.deepEqual(ended.effects[1], { type: 'countAbort', userId: 'alice' });
  });

  test('at the limit, the redraw still works and a counted abort does not', () => {
    const context = at(1000, { alice: 3 });
    const redrawn = apply(start, abort('alice', 1), context).pairing;
    assert.equal(refusal(redrawn, abort('alice', 2, THIRD), context), 'abortLimit');
  });

  test('a timeout counts against whoever was to move, and not before the deadline', () => {
    assert.equal(refusal(start, { type: 'firstMoveTimeout' }, at(29_999)), 'tooEarly');
    const white = apply(start, { type: 'firstMoveTimeout' }, at(30_000));
    assert.deepEqual(white.effects[1], { type: 'countAbort', userId: 'alice' });
    const moved = apply(start, move('alice')).pairing;
    const black = apply(moved, { type: 'firstMoveTimeout' }, at(31_000));
    assert.deepEqual(black.effects[1], { type: 'countAbort', userId: 'bob' });
  });

  test('nothing but the timeout applies once the deadline has passed', () => {
    assert.equal(refusal(start, move('alice'), at(30_000)), 'tooLate');
    assert.equal(refusal(start, abort('bob', 1), at(30_000)), 'tooLate');
  });

  test('an intent about a redrawn position does not touch the new one', () => {
    const redrawn = apply(start, abort('alice', 1)).pairing;
    assert.equal(refusal(redrawn, abort('bob', 1, THIRD)), 'staleDraw');
    assert.equal(refusal(redrawn, move('bob', 1)), 'staleDraw');
  });

  test('refuses moving out of turn, aborting after moving, strangers and repeats', () => {
    assert.equal(refusal(start, move('bob')), 'notAllowed');
    assert.equal(refusal(apply(start, move('alice')).pairing, abort('alice', 1)), 'notAllowed');
    assert.equal(refusal(start, abort('carol', 1)), 'notAllowed');
    assert.equal(refusal(start, abort('alice', 1, FIRST)), 'positionAlreadyDrawn');
    assert.equal(refusal(start, { type: 'gameFinished' }), 'notAllowed');
  });

  test('an ended pairing accepts nothing', () => {
    const ended = apply(start, { type: 'firstMoveTimeout' }, at(30_000)).pairing;
    for (const event of [move('alice'), abort('bob', 1), { type: 'gameFinished' } as const])
      assert.equal(refusal(ended, event), 'notAllowed');
  });
});
