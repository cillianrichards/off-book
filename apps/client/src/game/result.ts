// What a finished game says (P2-17): the score, why it ended and who won, in lila's words, and how it went
// for the player reading it. Pure, so every ending can be tested.

import type { GameTermination, GameView } from '@off-book/protocol';
import type { Colour } from '@off-book/rules';

export interface ResultText {
  /** As lila shows it: 1-0, 0-1, ½-½, or nothing for an aborted game. */
  readonly score: string;
  /** Why it ended, such as "Checkmate" or "Time out". */
  readonly reason: string;
  /** "White is victorious", "Black is victorious", "Draw", or nothing for an aborted game. */
  readonly outcome: string;
  /** How it went for the player reading it. */
  readonly forYou: 'won' | 'lost' | 'drew' | 'aborted';
}

const name = (colour: Colour): string => (colour === 'white' ? 'White' : 'Black');
const other = (colour: Colour): Colour => (colour === 'white' ? 'black' : 'white');

function reasonFor(termination: GameTermination | undefined, winner: Colour | undefined): string {
  switch (termination) {
    case 'checkmate':
      return 'Checkmate';
    case 'stalemate':
      return 'Stalemate';
    case 'insufficientMaterial':
      return 'Insufficient material';
    case 'fiftyMoves':
      return 'Fifty moves without progress';
    case 'fivefoldRepetition':
      return 'Fivefold repetition';
    case 'flag':
      return 'Time out';
    case 'abandonment':
      // The side that left is the one that did not win; a claimed draw names nobody.
      return winner === undefined ? 'Opponent left the game' : `${name(other(winner))} left the game`;
    case 'resign':
      return winner === undefined ? 'Resignation' : `${name(other(winner))} resigned`;
    case 'agreement':
      return 'Draw by mutual agreement';
    case 'threefoldRepetition':
      return 'Threefold repetition';
    case 'insufficientMaterialClaim':
      return 'Draw claimed: no way to lose';
    case 'aborted':
    case undefined:
      break;
  }
  return 'Game aborted';
}

/** The finished game's result, or undefined while it is still being played. */
export function resultOf(game: GameView, you: Colour): ResultText | undefined {
  if (game.status === 'started') return undefined;
  if (game.status === 'aborted' || game.result === undefined) {
    return { score: '', reason: 'Game aborted', outcome: '', forYou: 'aborted' };
  }
  const winner: Colour | undefined =
    game.result === '1-0' ? 'white' : game.result === '0-1' ? 'black' : undefined;
  return {
    score: winner === undefined ? '½-½' : game.result,
    reason: reasonFor(game.termination, winner),
    outcome: winner === undefined ? 'Draw' : `${name(winner)} is victorious`,
    forYou: winner === undefined ? 'drew' : winner === you ? 'won' : 'lost',
  };
}
