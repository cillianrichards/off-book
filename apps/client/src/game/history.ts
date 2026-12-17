// Move history (P2-27): stepping back through a game to its starting position and forward again, as on
// Lichess. Left and right step one move, up and down jump to the start and to the latest move, as in lila's
// round keyboard; buttons beside the move list do the same on a phone, and a move in the list can be
// chosen directly, as in lila. An earlier position is only for looking at. While the player is looking
// back the board stays where they put it, even if the opponent moves; if that makes it the player's turn,
// a "Your move" pop-up takes them back to the live position (decided 28 November 2026).
//
// Pure: the page keeps a History beside its Round and asks these functions what to show.

import { positionOf, type Round } from './round.ts';

export interface History {
  /** The ply on the board, counted from the starting FEN; undefined while following the live position. */
  readonly ply?: number;
  /** The opponent has moved, making it the player's turn, while they were looking back. */
  readonly yourMove: boolean;
}

export type Step = 'first' | 'prev' | 'next' | 'last';

export const LIVE: History = { yourMove: false };

/** The step an arrow key asks for, or undefined for any other key. */
export function stepForKey(key: string): Step | undefined {
  switch (key) {
    case 'ArrowLeft':
      return 'prev';
    case 'ArrowRight':
      return 'next';
    case 'ArrowUp':
      return 'first';
    case 'ArrowDown':
      return 'last';
    default:
      return undefined;
  }
}

/** How many moves the live position has, the player's own unconfirmed one included. */
export function latestPly(round: Round): number {
  return positionOf(round).moves.length;
}

/** The ply on the board. */
export function viewedPly(history: History, round: Round): number {
  const latest = latestPly(round);
  return history.ply === undefined ? latest : Math.min(history.ply, latest);
}

/** Whether the board shows an earlier position rather than the live one. */
export function isLookingBack(history: History, round: Round): boolean {
  return history.ply !== undefined && history.ply < latestPly(round);
}

/** Go to a ply; reaching the latest move follows the live position again. */
export function goTo(round: Round, ply: number): History {
  const latest = latestPly(round);
  const target = Math.max(0, Math.min(ply, latest));
  return target >= latest ? LIVE : { ply: target, yourMove: false };
}

export function step(history: History, round: Round, which: Step): History {
  const from = viewedPly(history, round);
  const target =
    which === 'first' ? 0 : which === 'prev' ? from - 1 : which === 'next' ? from + 1 : latestPly(round);
  const next = goTo(round, target);
  // Stepping about keeps the pop-up until the player is back at the live position.
  return next.ply === undefined ? next : { ...next, yourMove: history.yourMove };
}

/** The history once the server's message has turned `before` into `after`. */
export function afterMessage(history: History, before: Round, after: Round): History {
  if (history.ply === undefined) return history;
  if (history.ply >= latestPly(after)) return LIVE;
  const opponentMoved =
    after.game.ply > before.game.ply && after.game.status === 'started' && after.game.turn === after.you;
  return opponentMoved ? { ...history, yourMove: true } : history;
}

/** Whether to show the "Your move" pop-up: only while looking back in a game still being played. */
export function showsYourMove(history: History, round: Round): boolean {
  return (
    history.yourMove &&
    isLookingBack(history, round) &&
    round.game.status === 'started' &&
    round.game.turn === round.you
  );
}
