// What the game module announces, told to the pairing service (P3-17).

import type { GameBus } from '../game/index.ts';
import { errorFields, type Log } from '../log.ts';
import type { PairingService } from './service.ts';

export function connectPairings(bus: GameBus, pairings: PairingService, log: Log): void {
  const report = (pairingId: string) => (error: unknown) =>
    log.error('a pairing could not be told of its game', { pairing: pairingId, ...errorFields(error) });
  bus.subscribe('game.firstMove', ({ pairing: { pairingId, positionId }, userId, at }) => {
    void pairings.firstMove(pairingId, positionId, userId, at).catch(report(pairingId));
  });
  for (const [type, how] of [
    ['game.finished', 'finished'],
    ['game.aborted', 'aborted'],
  ] as const) {
    bus.subscribe(type, ({ pairing }) => {
      if (pairing === undefined) return;
      void pairings.gameOver(pairing.pairingId, pairing.positionId, how).catch(report(pairing.pairingId));
    });
  }
}
