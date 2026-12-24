// Joins challenges and rematches to pairings and the pool (P3-12, P3-15): draws a position neither player has
// had and pairs the two.

import type { Band } from '@off-book/protocol';

import type { Catalogue } from './catalogue/index.ts';
import type { ChallengePairings } from './challenges/index.ts';
import { type GameRecord, type GameService, newGameId } from './game/index.ts';
import { drawPosition, type PairingService, type PairingStore } from './pairing/index.ts';

/** Balanced meets Balanced, and Better meets Worse. */
const MATCHING = { balanced: 'balanced', better: 'worse', worse: 'better' } as const satisfies Record<
  Band,
  Band
>;

export interface ChallengePairingsOptions {
  readonly pairings: PairingService;
  readonly store: PairingStore;
  readonly games: GameService;
  readonly catalogue: Catalogue;
  /** The fair coin for colour in Balanced, as `drawPosition` takes it. */
  readonly random?: () => number;
}

export function challengePairings({
  pairings,
  store,
  games,
  catalogue,
  random,
}: ChallengePairingsOptions): ChallengePairings {
  return {
    canDraw: async band =>
      (await catalogue.draw(band === 'balanced' ? 'balanced' : 'unbalanced', [])) !== undefined,
    taken: async id => (await games.record(id)) !== undefined || (await store.load(id)) !== undefined,
    async open({ id, creator, taker, clock }) {
      const players = [creator, { userId: taker, band: MATCHING[creator.band] }] as const;
      const draw = await drawPosition(players, {
        catalogue,
        store,
        ...(random === undefined ? {} : { random }),
      });
      return draw !== undefined && (await pairings.start({ id, players, clock, draw }));
    },
    async gameOf(id) {
      const current = (await store.load(id))?.draws.at(-1);
      if (current === undefined) return undefined;
      return (await games.pairedGames(id)).find(game => game.positionId === current.positionId)?.id;
    },
  };
}

/**
 * A rematch (D-20): the same two players paired as if drawn against each other afresh, each keeping their
 * band, at the same time control. Gives the new game's id.
 */
export async function pairAgain(
  { players, pool, clock }: Pick<GameRecord, 'players' | 'pool' | 'clock'>,
  pairings: ChallengePairings,
): Promise<string | undefined> {
  if (pool === null) return undefined;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const id = newGameId();
    if (await pairings.taken(id)) continue;
    const opened = await pairings.open({
      id,
      creator: { userId: players.white, band: pool.bands.white },
      taker: players.black,
      clock: { initialSeconds: clock.initialSeconds, incrementSeconds: clock.incrementSeconds },
    });
    return opened ? await pairings.gameOf(id) : undefined;
  }
  return undefined;
}
