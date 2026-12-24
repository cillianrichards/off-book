// What the game module announces on the bus (P2-11), each once the change it describes is saved. Rating
// (Phase 4) and fair play (Phase 5) will listen; nothing does yet.

import type { Colour } from '@off-book/rules';

import type { Bus } from '../bus.ts';
import type { ClockSettings, GameTermination, Result } from './live-game.ts';

/** The pairing a game from the pool belongs to, and which of its draws the game is, by position (P3-17). */
export interface GamePairing {
  readonly pairingId: string;
  readonly positionId: string;
}

export type GameEvent =
  /**
   * A player of a paired game has made their first move. Unlike the others it is published as the move is
   * received, before it is saved, since the pairing's first-move timer is running against it.
   */
  | {
      readonly type: 'game.firstMove';
      readonly gameId: string;
      readonly userId: string;
      readonly pairing: GamePairing;
      readonly at: number;
    }
  | {
      readonly type: 'game.started';
      readonly gameId: string;
      readonly players: Readonly<Record<Colour, string>>;
      readonly initialFen: string;
      readonly clock: ClockSettings;
      readonly at: number;
    }
  | {
      readonly type: 'game.finished';
      readonly gameId: string;
      readonly players: Readonly<Record<Colour, string>>;
      readonly result: Result;
      readonly termination: GameTermination;
      readonly moveCount: number;
      /** Each side's time left at the end, and after each of its moves, in centiseconds. */
      readonly clock: {
        readonly remaining: Readonly<Record<Colour, number>>;
        readonly history: Readonly<Record<Colour, readonly number[]>>;
      };
      /** The pool position the game started from (P3-13); null if it did not come from the pool. */
      readonly positionId: string | null;
      /** Present for a game from the pool. */
      readonly pairing?: GamePairing;
      readonly at: number;
    }
  | {
      readonly type: 'game.aborted';
      readonly gameId: string;
      readonly pairing?: GamePairing;
      readonly at: number;
    };

export type GameBus = Bus<GameEvent>;
