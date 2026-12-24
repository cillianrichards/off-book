// The pairing module: the pairing state machine with reveal, redraw and abort (Phase 3, P3-06 to P3-11).
// Other modules use it only through this file.

export { connectPairings } from './connect.ts';
export { pairingGames } from './games.ts';
export { drawPosition, type DrawOptions, RECENT_POSITIONS } from './draw.ts';
export { PostgresPairingStore } from './postgres-store.ts';
export {
  type AbortCounts,
  FIRST_MOVE_MS,
  type PairingGames,
  PairingService,
  type PairingServiceOptions,
} from './service.ts';
export {
  ABORT_LIMIT,
  type Context,
  type Effect,
  type NewPairing,
  type PairingEvent,
  type Refusal,
  startPairing,
  type Transition,
  transition,
} from './transition.ts';
export type { Band, Draw, PairedPlayer, Pairing, PairingState, PairingStore } from './store.ts';
