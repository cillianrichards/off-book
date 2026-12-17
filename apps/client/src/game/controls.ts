// Which game actions a player has (P2-21 to P2-25), worked out as lila's round works them out, from the game
// as the server last described it. Pure; the server checks every action again.

import type { Colour } from '@off-book/rules';

import type { Round } from './round.ts';

/** How many moves a side has made since the starting FEN, whichever side moved first. */
export function movesBy(round: Round, colour: Colour): number {
  const firstMover: Colour = round.game.initialFen.split(' ')[1] === 'b' ? 'black' : 'white';
  const { ply } = round.game;
  return colour === firstMover ? Math.ceil(ply / 2) : Math.floor(ply / 2);
}

/** Abort, while the player has not yet moved; the server allows it then (P2-21). */
export function canAbort(round: Round): boolean {
  return round.game.status === 'started' && movesBy(round, round.you) === 0;
}

/** Resign, once the game can no longer be aborted: once both sides have moved, as lila's `resignable`. */
export function canResign(round: Round): boolean {
  return round.game.status === 'started' && round.game.ply >= 2;
}
