// Pairings as kept (P3-06): PostgreSQL in the live server, memory in tests, one contract
// (testing/pairings-contract.ts).

import type { Band, ClockSettings } from '@off-book/protocol';
import type { Colour } from '@off-book/rules';

export type { Band };
export type PairingState = 'revealed' | 'firstMoved' | 'playing' | 'finished' | 'aborted';

export interface PairedPlayer {
  readonly userId: string;
  readonly band: Band;
  readonly redrawUsed: boolean;
}

export interface Draw {
  readonly positionId: string;
  /** Who has White in this position. */
  readonly whiteId: string;
  /** Who is to move in the position, and so makes the first move; half the pool has Black to move. */
  readonly turn: Colour;
}

export interface Pairing {
  readonly id: string;
  /** In no order of colour, which can change with each draw. */
  readonly players: readonly [PairedPlayer, PairedPlayer];
  readonly clock: ClockSettings;
  readonly state: PairingState;
  /** The original position, then each redraw; the last is the one being played. */
  readonly draws: readonly Draw[];
  /** Epoch milliseconds, while a first move is awaited; otherwise null. */
  readonly firstMoveDeadline: number | null;
  readonly createdAt: number;
}

export interface PairingStore {
  /** Saves a new pairing; `duplicateId` if its id is taken, so the caller can pick another. */
  insert(pairing: Pairing): Promise<'inserted' | 'duplicateId'>;
  /** Saves a pairing's latest state. Draws are only ever added. */
  update(pairing: Pairing): Promise<void>;
  load(id: string): Promise<Pairing | undefined>;
  /**
   * The ids of the last `limit` positions a player has been shown, latest first, whether or not the game
   * was then aborted.
   */
  recentPositions(userId: string, limit: number): Promise<string[]>;
  /** Every pairing not yet finished or aborted, oldest first, to resume after a restart. */
  loadLive(): Promise<Pairing[]>;
}
