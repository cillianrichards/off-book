import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STANDARD_FEN } from '@off-book/rules';
import type { GameView } from '@off-book/protocol';

import {
  canAbort,
  canClaimThreefold,
  canGiveTime,
  canResign,
  drawState,
  movesBy,
  rematchState,
  takebackState,
} from './controls.ts';
import { applyMessage, roundFromState } from './round.ts';

const BLACK_FIRST = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const CLOCK = { initialSeconds: 600, incrementSeconds: 0, white: 60_000, black: 60_000, running: false };

function round(
  ply: number,
  you: 'white' | 'black' = 'white',
  initialFen = STANDARD_FEN,
  status: GameView['status'] = 'started',
) {
  return roundFromState({
    t: 'state',
    you,
    game: {
      id: 'abcd1234',
      players: { white: 'alice', black: 'bob' },
      initialFen,
      fen: initialFen,
      moves: Array.from({ length: ply }, () => 'x'),
      ply,
      turn: 'white',
      status,
      clock: CLOCK,
    },
    opponent: { connected: true },
  });
}

test('counts each side’s moves from whoever moved first', () => {
  assert.equal(movesBy(round(1), 'white'), 1);
  assert.equal(movesBy(round(1), 'black'), 0);
  assert.equal(movesBy(round(1, 'black', BLACK_FIRST), 'black'), 1);
  assert.equal(movesBy(round(1, 'black', BLACK_FIRST), 'white'), 0);
});

test('abort until the player has moved, then resign once both have, as lila', () => {
  assert.ok(canAbort(round(0)));
  assert.equal(canResign(round(0)), false);
  assert.equal(canAbort(round(1, 'white')), false, 'White has moved');
  assert.ok(canAbort(round(1, 'black')), 'Black has not');
  assert.equal(canResign(round(1, 'white')), false, 'Black may still abort, so nobody resigns yet');
  assert.ok(canResign(round(2)));
  assert.equal(canAbort(round(2, 'black')), false);
  assert.equal(canResign(round(2, 'white', STANDARD_FEN, 'finished')), false);
});

test('the draw button offers, waits while the player offers, and answers the opponent’s offer', () => {
  assert.equal(drawState(round(1)), 'none', 'still abortable');
  const playing = round(2, 'white');
  assert.equal(drawState(playing), 'offer');
  const offering = applyMessage(playing, { t: 'offers', draw: 'white' }).round;
  assert.equal(offering.game.drawOffer, 'white');
  assert.equal(drawState(offering), 'offering');
  assert.equal(drawState({ ...offering, you: 'black' }), 'answer');
  const withdrawn = applyMessage(offering, { t: 'offers' }).round;
  assert.equal('drawOffer' in withdrawn.game, false);
  assert.equal(drawState(withdrawn), 'offer');
  // Declined after an offer at ply 2: no new offer until ply 23, as in lila.
  const declined = applyMessage(offering, { t: 'offers', lastDrawOffer: { white: 2 } }).round;
  assert.equal(drawState(declined), 'recent');
  assert.equal(drawState({ ...declined, you: 'black' }), 'offer');
  assert.equal(drawState({ ...declined, game: { ...declined.game, ply: 22 } }), 'recent');
  assert.equal(drawState({ ...declined, game: { ...declined.game, ply: 23 } }), 'offer');
});

test('a threefold repetition may be claimed until the next move leaves it', () => {
  const playing = round(2, 'black');
  assert.equal(canClaimThreefold(playing), false);
  const repeated = applyMessage(playing, {
    t: 'move',
    ply: 2,
    san: 'Nf3',
    uci: 'g1f3',
    fen: STANDARD_FEN,
    clock: { white: 60_000, black: 60_000, running: true },
    threefold: true,
  }).round;
  assert.ok(canClaimThreefold(repeated));
  const left = applyMessage(repeated, {
    t: 'move',
    ply: 3,
    san: 'e5',
    uci: 'e7e5',
    fen: STANDARD_FEN,
    clock: { white: 60_000, black: 60_000, running: true },
  }).round;
  assert.equal(canClaimThreefold(left), false);
});

test('15 seconds may be given while the game is played, and the clocks take the new times', () => {
  const playing = round(0);
  assert.ok(canGiveTime(playing));
  assert.equal(canGiveTime(round(2, 'white', STANDARD_FEN, 'finished')), false);
  const given = applyMessage(playing, {
    t: 'moretime',
    colour: 'black',
    seconds: 15,
    clock: { white: 60_000, black: 61_500, running: false },
  }).round;
  assert.equal(given.game.clock.black, 61_500);
  assert.equal(given.game.clock.initialSeconds, 600);
});

test('the takeback button proposes, can be withdrawn, and answers the opponent’s proposal', () => {
  assert.equal(takebackState(round(1)), 'none', 'both sides must have moved');
  const playing = round(2, 'white');
  assert.equal(takebackState(playing), 'propose');
  const proposing = applyMessage(playing, { t: 'offers', takeback: 'white' }).round;
  assert.equal(takebackState(proposing), 'proposing');
  assert.equal(takebackState({ ...proposing, you: 'black' }), 'answer');
  assert.equal(takebackState(applyMessage(proposing, { t: 'offers' }).round), 'propose');
  // A player's preferences can rule them out of the game.
  assert.equal(takebackState({ ...playing, game: { ...playing.game, takebacks: false } }), 'none');
});

test('a rematch is offered in a finished pool game while the opponent is there (P3-15)', () => {
  const pool = { positionId: '1', version: 1, bands: { white: 'balanced', black: 'balanced' } } as const;
  const at = (
    rematch: GameView['rematch'],
    { status = 'finished', connected = true }: { status?: GameView['status']; connected?: boolean } = {},
  ) => {
    const base = round(4, 'white', STANDARD_FEN, status);
    return rematchState({
      ...base,
      game: { ...base.game, pool, ...(rematch === undefined ? {} : { rematch }) },
      opponent: { connected },
    });
  };
  assert.equal(at(undefined), 'offer');
  assert.equal(at({ offer: { by: 'white', band: 'worse' } }), 'offering');
  assert.equal(at({ offer: { by: 'black', band: 'worse' } }), 'answer');
  assert.equal(at({ gameId: 'wxyz5678' }, { connected: false }), 'started');
  assert.equal(at(undefined, { connected: false }), 'away');
  assert.equal(at(undefined, { status: 'aborted' }), 'none');
  assert.equal(at(undefined, { status: 'started' }), 'none');
  assert.equal(rematchState(round(4, 'white', STANDARD_FEN, 'finished')), 'none', 'not from the pool');
});
