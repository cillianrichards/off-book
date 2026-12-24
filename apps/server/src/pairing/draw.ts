// Drawing a pairing's next position (P3-11): one neither player has had recently, and who has White in it.

import type { Catalogue } from '../catalogue/index.ts';
import type { Band, Draw, PairingStore } from './store.ts';

/** How many of each player's latest positions are left out of their draws (D-05). */
export const RECENT_POSITIONS = 300;

export interface DrawOptions {
  readonly catalogue: Catalogue;
  readonly store: PairingStore;
  /** The fair coin for colour in Balanced; a number from 0 up to 1. */
  readonly random?: () => number;
}

export async function drawPosition(
  players: readonly [
    { readonly userId: string; readonly band: Band },
    { readonly userId: string; readonly band: Band },
  ],
  { catalogue, store, random = Math.random }: DrawOptions,
): Promise<Draw | undefined> {
  const [first, second] = players;
  const recent = await Promise.all(
    players.map(player => store.recentPositions(player.userId, RECENT_POSITIONS)),
  );
  const position = await catalogue.draw(first.band === 'balanced' ? 'balanced' : 'unbalanced', recent.flat());
  if (position === undefined) return undefined;

  // Balanced: a coin, independent of the position (D-13). Otherwise the Better player takes the better side.
  let firstIsWhite: boolean;
  if (first.band === 'balanced') firstIsWhite = random() < 0.5;
  else firstIsWhite = (first.band === 'better') === position.evalCp > 0;
  return {
    positionId: position.id,
    whiteId: firstIsWhite ? first.userId : second.userId,
    turn: position.turn,
  };
}
