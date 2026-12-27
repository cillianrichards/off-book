// The game WebSocket's messages and the views they carry, and the challenge API's, shared by server and
// client (P2-13 to P2-17), so neither can drift from the other. Types, and the time-control presets both
// offer; the server's checks on what clients send stay in the server.

import type { Colour, Termination } from '@off-book/rules';

export type GameStatus = 'started' | 'finished' | 'aborted';
export type Result = '1-0' | '0-1' | '1/2-1/2';
/**
 * How a game ended: by the rules (P2-03), on time, by abandonment, aborted before it began, or by the
 * players' choice: a resignation (P2-21), a draw agreed (P2-22) or claimed for threefold repetition
 * (P2-23), or claimed by a player who cannot lose, as lila's draw button allows (P2-22).
 */
export type GameTermination =
  | Termination
  | 'flag'
  | 'abandonment'
  | 'aborted'
  | 'resign'
  | 'agreement'
  | 'threefoldRepetition'
  | 'insufficientMaterialClaim';

export interface ClockSettings {
  readonly initialSeconds: number;
  readonly incrementSeconds: number;
}

export interface ClockReading {
  /** Each side's remaining time in centiseconds, as it stands when read. */
  readonly white: number;
  readonly black: number;
  readonly running: boolean;
}

export interface ClockView extends ClockSettings, ClockReading {}

/** A player's band: the side of the pool they chose (D-13). */
export type Band = 'balanced' | 'better' | 'worse';

/** The band and side a player's opponent takes: Balanced meets Balanced, and Better meets Worse. */
export function matchingBand(band: Band): Band {
  return band === 'better' ? 'worse' : band === 'worse' ? 'better' : 'balanced';
}

/** What a game from the pool records about where it started (P3-13). */
export interface GamePool {
  readonly positionId: string;
  readonly version: number;
  readonly bands: Readonly<Record<Colour, Band>>;
}

/** A pool position as anyone may see it, with what is needed to repeat the pool's search of it. */
export interface PositionView {
  readonly id: string;
  readonly poolVersion: number;
  readonly fen: string;
  /** The eval ratings use, in centipawns from White's point of view. */
  readonly evalCp: number;
  readonly search: {
    readonly nodes: number;
    readonly multipv: number;
    readonly hashMb: number;
    readonly threads: number;
  };
  readonly engine: { readonly bench: number; readonly network: string };
}

export interface GameView {
  readonly id: string;
  readonly players: Readonly<Record<Colour, string>>;
  readonly initialFen: string;
  /** Absent for a game that did not start from a pool position. */
  readonly pool?: GamePool;
  readonly fen: string;
  /** Every move since the starting FEN, in SAN; the client rebuilds the game from these (P2-09). */
  readonly moves: readonly string[];
  readonly ply: number;
  readonly turn: Colour;
  readonly status: GameStatus;
  readonly result?: Result;
  readonly termination?: GameTermination;
  readonly clock: ClockView;
  /** The player offering a draw, while one is (P2-22). */
  readonly drawOffer?: Colour;
  /** The ply of each side's latest draw offer: a player may not offer again within 20 plies, as in lila. */
  readonly lastDrawOffer?: Partial<Record<Colour, number>>;
  /** Set while the position has occurred three times, so either player may claim a draw (P2-23). */
  readonly threefold?: true;
  /** The player proposing a takeback, while one is (P2-25). */
  readonly takebackOffer?: Colour;
  /** Set when a player's preferences rule takebacks out of this game, as lila's do (P2-25). */
  readonly takebacks?: false;
  /** What stands about a rematch, once the game has finished (P3-15). */
  readonly rematch?: Rematch;
}

/** The offer standing, if any, then the game it became. */
export interface Rematch {
  /** Who offers, and the band and side they would play: their opponent would take the matching one. */
  readonly offer?: { readonly by: Colour; readonly band: Band };
  readonly gameId?: string;
}

export type ClientMessage =
  | { readonly t: 'ping' }
  /**
   * A move meant for `ply`, the number of moves already played, so a resend is harmless (P2-06), with
   * the network lag the client measures, in milliseconds, for lag compensation (P2-07).
   */
  | { readonly t: 'move'; readonly ply: number; readonly uci: string; readonly lag?: number }
  | { readonly t: 'abort' }
  /** Resigns, once the game can no longer be aborted (P2-21). */
  | { readonly t: 'resign' }
  /** The draw button (P2-22): offers a draw, or accepts the opponent's; `yes: false` declines it. */
  | { readonly t: 'draw'; readonly yes: boolean }
  /** Claims a draw by threefold repetition (P2-23). */
  | { readonly t: 'threefold' }
  /** Gives the opponent 15 seconds (P2-24). */
  | { readonly t: 'moretime' }
  /** The takeback button (P2-25): proposes one, or accepts the opponent's; `yes: false` withdraws or declines. */
  | { readonly t: 'takeback'; readonly yes: boolean }
  /**
   * The rematch button (P3-15), with the band and side the sender would play: accepts the opponent's offer if
   * it is for the matching one, and otherwise makes an offer in its place.
   */
  | { readonly t: 'rematch'; readonly yes: true; readonly band: Band }
  /** Withdraws a rematch offer, or declines the opponent's. */
  | { readonly t: 'rematch'; readonly yes: false }
  /** Asks for the whole game again, as a client does when the plies it was sent skip one (P2-09). */
  | { readonly t: 'resync' }
  /** Claims the game from an opponent who has left it (P2-10). */
  | { readonly t: 'claim'; readonly outcome: 'win' | 'draw' };

export type Rejection =
  | 'badMessage'
  | 'gameOver'
  | 'stale'
  | 'notYourTurn'
  | 'illegal'
  | 'notAllowed'
  /** The player has used all their aborts in a row, and must play (P3-10). */
  | 'abortLimit'
  /** The server is shutting down cleanly; the client should reconnect and resend (P2-08). */
  | 'restarting'
  /** The opponent has not been gone long enough, or it is the claimer's own turn (P2-10). */
  | 'notClaimable';

/** Whether a player's opponent is connected, and if not, from when the game can be claimed (P2-10). */
export interface OpponentStatus {
  readonly connected: boolean;
  /** Epoch milliseconds; present while the opponent is disconnected from a game in play. */
  readonly claimableAt?: number;
}

export type ServerMessage =
  /**
   * The whole game, sent on every connection and on request. The client rebuilds its board from these
   * moves, never from its own history (P2-09).
   */
  | { readonly t: 'state'; readonly you: Colour; readonly game: GameView; readonly opponent: OpponentStatus }
  /** The opponent has disconnected or come back. */
  | ({ readonly t: 'opponent' } & OpponentStatus)
  /** A move played, sent to both players; `ply` counts from 0, so a gap shows a missed message. */
  | {
      readonly t: 'move';
      readonly ply: number;
      readonly san: string;
      readonly uci: string;
      readonly fen: string;
      readonly clock: ClockReading;
      /** Set when the move repeats a position for the third time, so either player may claim a draw (P2-23). */
      readonly threefold?: true;
    }
  | {
      readonly t: 'end';
      readonly status: Exclude<GameStatus, 'started'>;
      readonly result?: Result;
      readonly termination: GameTermination;
      readonly clock: ClockReading;
    }
  /** The offers standing now, sent to both players whenever one is made, answered or lapses (P2-22). */
  | {
      readonly t: 'offers';
      readonly draw?: Colour;
      readonly lastDrawOffer?: Partial<Record<Colour, number>>;
      readonly takeback?: Colour;
    }
  /** What stands about a rematch now, sent to both whenever it changes; with a `gameId`, both go there (P3-15). */
  | ({ readonly t: 'rematch' } & Rematch)
  /** A player gave their opponent more time (P2-24): who got it, how much, and the clocks now. */
  | {
      readonly t: 'moretime';
      readonly colour: Colour;
      readonly seconds: number;
      readonly clock: ClockReading;
    }
  /** A resent move that was already played: nothing changed. */
  | { readonly t: 'ack'; readonly ply: number }
  /** An intent refused; `ply` is the game's current ply, so the client can tell it is behind. */
  | { readonly t: 'rejected'; readonly reason: Rejection; readonly ply?: number }
  | { readonly t: 'pong' };

/** The time controls a challenge may use: Lichess's quick-pairing presets (P2-13). Only 10+0 is rated. */
export const TIME_CONTROL_PRESETS: readonly ClockSettings[] = [
  { initialSeconds: 60, incrementSeconds: 0 },
  { initialSeconds: 120, incrementSeconds: 1 },
  { initialSeconds: 180, incrementSeconds: 0 },
  { initialSeconds: 180, incrementSeconds: 2 },
  { initialSeconds: 300, incrementSeconds: 0 },
  { initialSeconds: 300, incrementSeconds: 3 },
  { initialSeconds: 600, incrementSeconds: 0 },
  { initialSeconds: 600, incrementSeconds: 5 },
  { initialSeconds: 900, incrementSeconds: 10 },
  { initialSeconds: 1800, incrementSeconds: 0 },
  { initialSeconds: 1800, incrementSeconds: 20 },
];

export interface ChallengeView {
  readonly id: string;
  readonly creator: { readonly id: string; readonly handle: string };
  readonly clock: ClockSettings;
  /** The creator's band and side; whoever accepts takes the matching one. */
  readonly band: Band;
  /** `accepted` until both players are on the page, when the game starts; `failed` if it could not. */
  readonly status: 'open' | 'accepted' | 'cancelled' | 'expired' | 'failed';
  /** An accepted challenge whose players have not met on its page by then expires too. */
  readonly expiresAt: number;
  /** Whoever accepted it. */
  readonly acceptor?: PlayerView;
  /** Once started, the game being played: a redraw replaces it with another. */
  readonly gameId?: string;
}

/** What a player of a game from the pool needs while first moves are awaited (P3-14). */
export interface RevealView {
  /** The game the pairing is playing, or last played: after a redraw, not the one asked about. */
  readonly gameId: string;
  /** Who must make their first move, and how long they have left; null once neither is awaited. */
  readonly firstMove: { readonly colour: Colour; readonly msLeft: number } | null;
  /** Whether the asking player's abort would draw a new position, against the same opponent. */
  readonly redrawAvailable: boolean;
  /** How many more games in a row they may abort. */
  readonly abortsLeft: number;
}

/** A player as others see them. */
export interface PlayerView {
  readonly id: string;
  readonly handle: string;
}

/**
 * Whether a threefold repetition is claimed for a player automatically (P2-23), with lila's choices: always,
 * only with under 30 seconds on their clock, or never.
 */
export type AutoThreefold = 'always' | 'time' | 'never';

/** Whether takebacks may be proposed in a player's games (P2-25), with lila's choices. */
export type TakebackPreference = 'always' | 'casual' | 'never';

/** A player's game preferences, as lila keeps them. */
export interface Preferences {
  readonly autoThreefold: AutoThreefold;
  readonly takeback: TakebackPreference;
}

/** lila's defaults, which a player has until they change them. */
export const DEFAULT_PREFERENCES: Preferences = { autoThreefold: 'always', takeback: 'always' };
