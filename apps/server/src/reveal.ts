// The reveal screen's facts (P3-14), joined from the game, its pairing and the player's abort count:
//   GET /api/games/:id/pairing   for the two players of a game from the pool
// Asked for a game that has been redrawn away from, it names the one that replaced it.

import type { RevealView } from '@off-book/protocol';

import type { GameService } from './game/index.ts';
import { json, type Routes } from './http.ts';
import { ABORT_LIMIT, type PairingService } from './pairing/index.ts';
import type { Authenticate } from './server.ts';
import type { Time } from './time.ts';

export interface RevealOptions {
  readonly games: GameService;
  readonly pairings: PairingService;
  readonly consecutiveAborts: (userIds: readonly string[]) => Promise<ReadonlyMap<string, number>>;
  readonly authenticate: Authenticate;
  readonly time: Time;
}

export function revealRoutes({
  games,
  pairings,
  consecutiveAborts,
  authenticate,
  time,
}: RevealOptions): Routes {
  return async (request, response, url) => {
    const id = /^\/api\/games\/([0-9A-Za-z]{8})\/pairing$/.exec(url.pathname)?.[1];
    if (id === undefined || (request.method !== 'GET' && request.method !== 'HEAD')) return false;
    const view = await reveal(id, await authenticate(request));
    if (view === undefined) json(response, 404, { error: 'No pairing of yours at this game' });
    else json(response, 200, view);
    return true;
  };

  async function reveal(id: string, userId: string | undefined): Promise<RevealView | undefined> {
    const record = await games.record(id);
    if (userId === undefined || record?.pool == null) return undefined;
    if (record.players.white !== userId && record.players.black !== userId) return undefined;
    // Waits for the pairing's work in hand, so the games read next include any redraw's.
    const pairing = await pairings.view(record.pool.pairingId);
    const draw = pairing?.draws.at(-1);
    const player = pairing?.players.find(candidate => candidate.userId === userId);
    if (pairing === undefined || draw === undefined || player === undefined) return undefined;
    const current = (await games.pairedGames(pairing.id)).find(game => game.positionId === draw.positionId);
    const aborts = (await consecutiveAborts([userId])).get(userId) ?? 0;
    const { state, firstMoveDeadline } = pairing;
    const second = draw.turn === 'white' ? 'black' : 'white';
    return {
      gameId: current?.id ?? id,
      firstMove:
        (state === 'revealed' || state === 'firstMoved') && firstMoveDeadline !== null
          ? {
              colour: state === 'revealed' ? draw.turn : second,
              msLeft: Math.max(0, firstMoveDeadline - time.now()),
            }
          : null,
      redrawAvailable: !player.redrawUsed,
      abortsLeft: Math.max(0, ABORT_LIMIT - aborts),
    };
  }
}
