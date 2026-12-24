// The pairing service's games (P3-17): the game module's games, started from catalogue positions.

import type { FindPosition } from '../catalogue/index.ts';
import type { GameService } from '../game/index.ts';
import type { PairingGames } from './service.ts';
import type { Draw, PairedPlayer, Pairing } from './store.ts';

export function pairingGames(games: GameService, findPosition: FindPosition): PairingGames {
  return {
    async start(pairing, draw) {
      const position = await findPosition(draw.positionId);
      if (position === undefined) throw new Error(`There is no position ${draw.positionId}`);
      const [white, black] = seats(pairing, draw);
      const created = await games.create({
        white: white.userId,
        black: black.userId,
        initialFen: position.fen,
        clock: pairing.clock,
        pool: {
          positionId: position.id,
          version: position.poolVersion,
          bands: { white: white.band, black: black.band },
          pairingId: pairing.id,
        },
      });
      if (!created.ok) throw new Error(created.error);
    },
    abort: (pairing, draw) => games.abortPaired({ pairingId: pairing.id, positionId: draw.positionId }),
    // A game starts its own clocks once both sides have moved.
    startClocks: async () => {},
    async state(pairing, draw) {
      const paired = await games.pairedGames(pairing.id);
      return paired.find(game => game.positionId === draw.positionId);
    },
    unfinished: () => games.startedPairedGames(),
  };
}

function seats({ players }: Pairing, { whiteId }: Draw): [PairedPlayer, PairedPlayer] {
  const [first, second] = players;
  return first.userId === whiteId ? [first, second] : [second, first];
}
