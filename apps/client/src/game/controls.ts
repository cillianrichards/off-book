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

/** Claim a draw by threefold repetition, which either player may while the position stands (P2-23). */
export function canClaimThreefold(round: Round): boolean {
  return round.game.status === 'started' && round.game.threefold === true;
}

/**
 * The draw button (P2-22): offered once the game can no longer be aborted, as lila's `drawable`. While
 * the opponent offers, the player answers instead; while the player offers, it waits.
 */
export function drawState(round: Round): 'none' | 'offer' | 'offering' | 'answer' | 'recent' {
  if (!canResign(round)) return 'none';
  const offer = round.game.drawOffer;
  if (offer === round.you) return 'offering';
  if (offer !== undefined) return 'answer';
  const last = round.game.lastDrawOffer?.[round.you];
  return last !== undefined && last >= round.game.ply - 20 ? 'recent' : 'offer';
}

/**
 * The rematch button (P3-15), as lila's: once a game from the pool has finished, and while the opponent is
 * still there to accept.
 */
export function rematchState(round: Round): 'none' | 'away' | 'offer' | 'offering' | 'answer' | 'started' {
  if (round.game.status !== 'finished' || round.game.pool === undefined) return 'none';
  const { offer, gameId } = round.game.rematch ?? {};
  if (gameId !== undefined) return 'started';
  if (offer?.by === round.you) return 'offering';
  if (!round.opponent.connected) return 'away';
  return offer === undefined ? 'offer' : 'answer';
}

/** Give the opponent 15 seconds, as lila's button does, while the game is being played (P2-24). */
export function canGiveTime(round: Round): boolean {
  return round.game.status === 'started';
}

/**
 * The takeback button (P2-25), as lila's: once both sides have moved, unless a player's preferences rule
 * takebacks out of the game. While the opponent proposes one, the player answers instead.
 */
export function takebackState(round: Round): 'none' | 'propose' | 'proposing' | 'answer' {
  if (!canResign(round) || round.game.takebacks === false) return 'none';
  const offer = round.game.takebackOffer;
  if (offer === undefined) return 'propose';
  return offer === round.you ? 'proposing' : 'answer';
}
