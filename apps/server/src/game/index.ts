// The game module: live games, their moves and clocks. Other modules use it only through this file.

export type { GameBus, GameEvent, GamePairing } from './events.ts';
export { GAME_ID, newGameId } from './ids.ts';
export type {
  ClockReading,
  ClockSettings,
  ClockView,
  GameStatus,
  GameTermination,
  GameView,
  PoolStart,
  Result,
} from './live-game.ts';
export { gamePgn } from './pgn.ts';
export type { PgnOptions } from './pgn.ts';
export { PostgresGameStore } from './postgres-store.ts';
export type { ClientMessage, OpponentStatus, Rejection, ServerMessage } from './protocol.ts';
export { GameService } from './service.ts';
export type {
  Connection,
  CreateGame,
  CreatedGame,
  GameServiceOptions,
  Join,
  PairedGame,
  PlayerSocket,
} from './service.ts';
export type { GameRecord, GameStore } from './store.ts';
