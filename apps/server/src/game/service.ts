// The game service: the sole authority on board state and clocks. Live games are held in memory, as
// lila holds them (D-01), and saved to PostgreSQL as they change (P2-08). Clients only propose; the
// service decides and tells both players.

import type { Colour } from '@off-book/rules';
import {
  type Band,
  DEFAULT_PREFERENCES,
  matchingBand,
  type Preferences,
  type Rematch,
} from '@off-book/protocol';

import { errorFields, type Log } from '../log.ts';
import type { Time, Timer } from '../time.ts';
import type { GameBus, GameEvent, GamePairing } from './events.ts';
import { newGameId } from './ids.ts';
import {
  type GameStatus,
  type ClockSettings,
  type Ending,
  type GameView,
  LiveGame,
  MORE_TIME_CS,
  type PoolStart,
} from './live-game.ts';
import {
  type ClientMessage,
  type OpponentStatus,
  parseClientMessage,
  type ServerMessage,
} from './protocol.ts';
import type { GameRecord, GameStore } from './store.ts';

/** One open WebSocket, as the game service sees it. */
export interface PlayerSocket {
  send(message: ServerMessage): void;
  close(code: number, reason: string): void;
}

/** What the WebSocket layer calls when a socket it attached receives a message or closes. */
export interface Connection {
  receive(text: string): void;
  closed(): void;
}

export type Join =
  | { readonly ok: true; attach(socket: PlayerSocket): Connection }
  | { readonly ok: false; readonly error: 'notFound' | 'notAPlayer' | 'unavailable' };

export interface CreateGame {
  readonly white: string;
  readonly black: string;
  readonly initialFen: string;
  readonly clock: ClockSettings;
  /** Set for a game from the pool (P3-13). */
  readonly pool?: PoolStart;
  /** The id to use, as a game from a challenge takes the challenge's (P2-13); a fresh one otherwise. */
  readonly id?: string;
}

export type CreatedGame =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly error: string };

/** How far one game of a pairing has got (P3-17). */
export interface PairedGame {
  readonly id: string;
  readonly positionId: string;
  readonly status: GameStatus;
  readonly moves: number;
}

export interface GameServiceOptions {
  readonly time: Time;
  readonly log: Log;
  readonly store: GameStore;
  /** Where games announce that they started, finished or were aborted (P2-11). */
  readonly bus: GameBus;
  /** How long a move may wait to be saved, unless the game's status changes first (P2-08). */
  readonly saveDelayMs?: number;
  /**
   * Hold every request until `resume` has loaded the live games (P2-26). A process waiting for the
   * live-games lock must not load a game, even to show it, or it would hold a copy it does not own.
   */
  readonly waitForResume?: boolean;
  /**
   * A player's abort of a paired game, which is the pairing's to decide (P3-17): it ends the game with
   * `abortPaired` if it allows it, or says why not. Without this, a paired game aborts like any other.
   */
  readonly pairedAbort?: (
    pairing: GamePairing,
    userId: string,
  ) => Promise<'abortLimit' | 'notAllowed' | undefined>;
  /**
   * Pairs the players of a finished game from the pool again (P3-15), in the bands they agreed, giving the new game's id, or undefined
   * if that could not be done. Without this, no rematch can be offered.
   */
  readonly rematch?: (game: GameRecord, bands: Readonly<Record<Colour, Band>>) => Promise<string | undefined>;
  /** A player's preferences, for claiming a threefold repetition for them (P2-23); lila's defaults if absent. */
  readonly preferencesOf?: (userId: string) => Promise<Preferences>;
}

interface Entry {
  readonly game: LiveGame;
  readonly sockets: Record<Colour, Set<PlayerSocket>>;
  /** When each player's last socket closed, or undefined while they have one open (P2-10). */
  readonly offlineSince: Record<Colour, number | undefined>;
  /** The server's own check for the side to move's flag (P2-07). */
  flagCheck?: Timer;
  /** The pending save of moves not yet written (P2-08). */
  saveTimer?: Timer;
  /** Every save of this game, chained so that each writes a later state than the one before. */
  saving: Promise<void>;
  /** Events to publish once the state they describe is saved (P2-11). */
  readonly unpublished: GameEvent[];
  /** A decision waiting on something outside the game, such as the players' preferences (P2-23). */
  deciding: Promise<void>;
  /** Whether both players' preferences allow takebacks, as last read (P2-25). */
  takebacks: boolean;
  /** Held in memory only, like the other offers (P3-15). */
  rematch: Rematch;
}

// D-01: a move is saved within 30 seconds, the delay lila's GameProxy uses.
const SAVE_DELAY_MS = 30_000;
// lila's finisher aborts rather than flags a game whose last move came before the server started, if the
// server started less than two minutes ago: its clock ran out because the server was down.
const RESTART_GRACE_MS = 120_000;
// On a clean shutdown lila gives the side to move 20 seconds and the other side 10.
const SHUTDOWN_ALLOWANCE_CS = { toMove: 2000, other: 1000 } as const;

const other = (colour: Colour): Colour => (colour === 'white' ? 'black' : 'white');

export class GameService {
  readonly #time: Time;
  readonly #log: Log;
  readonly #store: GameStore;
  readonly #bus: GameBus;
  readonly #saveDelayMs: number;
  readonly #pairedAbort: GameServiceOptions['pairedAbort'];
  readonly #rematch: GameServiceOptions['rematch'];
  readonly #preferencesOf: ((userId: string) => Promise<Preferences>) | undefined;
  readonly #games = new Map<string, Entry>();
  readonly #startedAt: number;
  #stopping = false;
  #resumed = false;
  #resolveLoaded: () => void = () => {};
  readonly #loaded: Promise<void>;

  constructor(options: GameServiceOptions) {
    this.#time = options.time;
    this.#log = options.log;
    this.#store = options.store;
    this.#bus = options.bus;
    this.#saveDelayMs = options.saveDelayMs ?? SAVE_DELAY_MS;
    this.#preferencesOf = options.preferencesOf;
    this.#pairedAbort = options.pairedAbort;
    this.#rematch = options.rematch;
    this.#startedAt = this.#time.now();
    this.#loaded = new Promise(resolve => {
      this.#resolveLoaded = resolve;
    });
    if (options.waitForResume !== true) {
      this.#resumed = true;
      this.#resolveLoaded();
    }
  }

  /** Whether the live games are loaded, so requests are being answered (P2-26). */
  get ready(): boolean {
    return this.#resumed;
  }

  /** Waits for the live games: true once loaded, false if the service stopped before they were. */
  async #whenLoaded(): Promise<boolean> {
    await this.#loaded;
    return this.#resumed;
  }

  /**
   * Reloads every game still being played, after a restart (P2-08). A game whose clock ran out while the
   * server was down ends at once, aborted if the server has only just started, as lila does.
   */
  async resume(): Promise<number> {
    let resumed = 0;
    for (const record of await this.#store.loadStarted()) {
      let game: LiveGame;
      try {
        game = LiveGame.restore(record);
      } catch (error) {
        this.#log.error('a saved game could not be restored', { game: record.id, ...errorFields(error) });
        continue;
      }
      this.#checkFlag(this.#add(game));
      resumed += 1;
    }
    this.#log.info('games resumed', { count: resumed });
    this.#resumed = true;
    this.#resolveLoaded();
    return resumed;
  }

  async create(input: CreateGame): Promise<CreatedGame> {
    if (!(await this.#whenLoaded())) throw new Error('The server stopped before loading its games');
    // A clash between random eight-character ids is all but impossible, but costs only a retry.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const created = LiveGame.create({ ...input, id: input.id ?? newGameId(), now: this.#time.now() });
      if (!created.ok) return created;
      const { game } = created;
      if ((await this.#store.insert(game.toRecord())) === 'duplicateId') {
        if (input.id !== undefined) return { ok: false, error: 'A game with that id already exists.' };
        continue;
      }
      this.#add(game);
      this.#log.info('game created', { game: game.id });
      const { id, players, clock } = game;
      const initialFen = game.view(game.createdAt).initialFen;
      this.#bus.publish({ type: 'game.started', gameId: id, players, initialFen, clock, at: game.createdAt });
      return { ok: true, id: game.id };
    }
    throw new Error('Could not find an unused game id');
  }

  async view(id: string): Promise<GameView | undefined> {
    if (!(await this.#whenLoaded())) return undefined;
    const live = this.#games.get(id);
    if (live !== undefined) return live.game.view(this.#time.now());
    const record = await this.#store.load(id);
    return record === undefined ? undefined : LiveGame.restore(record).view(this.#time.now());
  }

  /** The game as last played, live or saved, for exports such as PGN (P2-18). */
  async record(id: string): Promise<GameRecord | undefined> {
    if (!(await this.#whenLoaded())) return undefined;
    const live = this.#games.get(id);
    return live !== undefined ? live.game.toRecord() : this.#store.load(id);
  }

  /** Every game of a pairing, as far as it has got. */
  async pairedGames(pairingId: string): Promise<PairedGame[]> {
    if (!(await this.#whenLoaded())) throw new Error('The server stopped before loading its games');
    const saved = await this.#store.loadPaired(pairingId);
    return saved.map(record => {
      const live = this.#games.get(record.id);
      const { pool, status, moves } = live === undefined ? record : live.game.toRecord();
      return { id: record.id, positionId: (pool as PoolStart).positionId, status, moves: moves.length };
    });
  }

  /** The pairing and position of every paired game still being played. */
  async startedPairedGames(): Promise<GamePairing[]> {
    if (!(await this.#whenLoaded())) return [];
    return [...this.#games.values()].flatMap(({ game }) =>
      game.status === 'started' && game.pool !== undefined ? [pairingOf(game.pool)] : [],
    );
  }

  /** Ends a paired game as aborted, if it is still being played. */
  async abortPaired({ pairingId, positionId }: GamePairing): Promise<void> {
    if (!(await this.#whenLoaded())) return;
    for (const entry of this.#games.values()) {
      const { pool } = entry.game;
      if (pool?.pairingId !== pairingId || pool.positionId !== positionId) continue;
      const ending = entry.game.cancel(this.#time.now());
      if (ending !== undefined) this.#finish(entry, ending);
    }
    await this.settled();
  }

  async join(id: string, userId: string): Promise<Join> {
    if (!(await this.#whenLoaded())) return { ok: false, error: 'unavailable' };
    const entry = await this.#entry(id);
    if (entry === undefined) return { ok: false, error: 'notFound' };
    const colour = entry.game.colourOf(userId);
    if (colour === undefined) return { ok: false, error: 'notAPlayer' };
    // Read afresh at every join, so a player sees whether takebacks are allowed as preferences stand now.
    entry.takebacks = await this.#takebacksAllowed(entry);
    return { ok: true, attach: socket => this.#attach(entry, colour, socket) };
  }

  /**
   * A clean shutdown (P2-08): every game in play gets lila's allowance, 20 seconds for the side to move
   * and 10 for the other, and is saved. Intents arriving afterwards are refused.
   */
  async shutdown(): Promise<void> {
    this.#stopping = true;
    // Stopping before the games were loaded: release anything waiting for them, unanswered.
    this.#resolveLoaded();
    for (const entry of this.#games.values()) {
      entry.flagCheck?.cancel();
      if (entry.game.status !== 'started') continue;
      entry.game.giveTime(entry.game.turn, SHUTDOWN_ALLOWANCE_CS.toMove);
      entry.game.giveTime(other(entry.game.turn), SHUTDOWN_ALLOWANCE_CS.other);
      void this.#save(entry);
    }
    await this.settled();
    for (const entry of this.#games.values()) entry.saveTimer?.cancel();
  }

  /** Stops every timer without saving anything, as a crash would. For tests. */
  halt(): void {
    this.#stopping = true;
    for (const entry of this.#games.values()) {
      entry.flagCheck?.cancel();
      entry.saveTimer?.cancel();
    }
  }

  /** Resolves once every save already started has finished. */
  async settled(): Promise<void> {
    await Promise.all([...this.#games.values()].map(entry => entry.deciding));
    await Promise.all([...this.#games.values()].map(entry => entry.saving));
  }

  async #entry(id: string): Promise<Entry | undefined> {
    const live = this.#games.get(id);
    if (live !== undefined) return live;
    // Games in play are all in memory since `resume`; this loads a finished one for its players to see.
    const record = await this.#store.load(id);
    if (record === undefined) return undefined;
    return this.#games.get(id) ?? this.#add(LiveGame.restore(record));
  }

  #add(game: LiveGame): Entry {
    // Both players count as away until they connect, as in lila, including after a restart.
    const now = this.#time.now();
    const entry: Entry = {
      game,
      sockets: { white: new Set(), black: new Set() },
      offlineSince: { white: now, black: now },
      saving: Promise.resolve(),
      deciding: Promise.resolve(),
      takebacks: true,
      rematch: {},
      unpublished: [],
    };
    this.#games.set(game.id, entry);
    return entry;
  }

  #attach(entry: Entry, colour: Colour, socket: PlayerSocket): Connection {
    entry.sockets[colour].add(socket);
    if (entry.offlineSince[colour] !== undefined) {
      entry.offlineSince[colour] = undefined;
      this.#sendTo(entry, other(colour), { t: 'opponent', connected: true });
    }
    socket.send(this.#state(entry, colour));
    return {
      receive: text => {
        const message = parseClientMessage(text);
        if (message === undefined) socket.send({ t: 'rejected', reason: 'badMessage' });
        else if (this.#stopping) socket.send({ t: 'rejected', reason: 'restarting' });
        else this.#handle(entry, colour, message, socket);
      },
      closed: () => {
        entry.sockets[colour].delete(socket);
        if (entry.sockets[colour].size === 0) {
          entry.offlineSince[colour] = this.#time.now();
          // An offer stands only while its maker is there to play.
          if (entry.rematch.offer?.by === colour) this.#rematchChanged(entry, {});
          this.#sendTo(entry, other(colour), { t: 'opponent', ...this.#statusOf(entry, colour) });
        }
        this.#forgetIfDone(entry);
      },
    };
  }

  #handle(entry: Entry, colour: Colour, message: ClientMessage, socket: PlayerSocket): void {
    const { game } = entry;
    const now = this.#time.now();
    switch (message.t) {
      case 'ping':
        socket.send({ t: 'pong' });
        break;
      case 'resync':
        socket.send(this.#state(entry, colour));
        break;
      case 'claim': {
        // Abandonment (P2-10): the opponent has been gone long enough, and it is their turn.
        const gone = this.#statusOf(entry, other(colour)).claimableAt;
        const ending =
          gone !== undefined && gone <= now ? game.abandon(colour, message.outcome, now) : undefined;
        if (ending === undefined) socket.send({ t: 'rejected', reason: 'notClaimable', ply: game.ply });
        else this.#finish(entry, ending);
        break;
      }
      case 'move': {
        const outcome = game.move(colour, { ply: message.ply, uci: message.uci, lagMs: message.lag }, now);
        if (outcome.kind === 'duplicate') socket.send({ t: 'ack', ply: outcome.ply });
        else if (outcome.kind === 'rejected')
          socket.send({ t: 'rejected', reason: outcome.reason, ply: game.ply });
        else if (outcome.kind === 'flagged') this.#finish(entry, this.#timeRanOut(entry, now));
        else {
          const { ply, san, uci, fen, clock } = outcome;
          if (game.pool !== undefined && game.ply <= 2) {
            this.#bus.publish({
              type: 'game.firstMove',
              gameId: game.id,
              userId: game.players[colour],
              pairing: pairingOf(game.pool),
              at: now,
            });
          }
          const played: ServerMessage = {
            t: 'move',
            ply,
            san,
            uci,
            fen,
            clock,
            ...(outcome.threefold ? { threefold: true } : {}),
          };
          if (outcome.threefold && outcome.ending === undefined) this.#autoThreefold(entry);
          if (outcome.ending !== undefined) this.#finish(entry, outcome.ending, played);
          else if (outcome.offersChanged) {
            // Told after the move, so a player never sees the offer go before the move that withdrew it.
            this.#broadcast(entry, played);
            this.#offersChanged(entry);
            this.#saveSoon(entry);
            this.#scheduleFlagCheck(entry);
          } else if (game.ply <= 2) {
            // Each side's first move is a status change (D-01): as lila does, it is saved before either
            // player hears of it, so a first move a player has seen is never lost to a crash.
            void this.#save(entry).then(() => this.#broadcast(entry, played));
            this.#scheduleFlagCheck(entry);
          } else {
            this.#broadcast(entry, played);
            this.#saveSoon(entry);
            this.#scheduleFlagCheck(entry);
          }
        }
        break;
      }
      case 'abort': {
        const pairedAbort = this.#pairedAbort;
        if (game.pool !== undefined && pairedAbort !== undefined && game.movesBy(colour) === 0) {
          // Asked at once, so the pairing hears of it in order with any move.
          void pairedAbort(pairingOf(game.pool), game.players[colour]).then(
            refusal => {
              if (refusal !== undefined) socket.send({ t: 'rejected', reason: refusal, ply: game.ply });
            },
            (error: unknown) => {
              this.#log.error('a paired abort failed', { game: game.id, ...errorFields(error) });
              socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
            },
          );
          break;
        }
        const ending =
          pairedAbort === undefined || game.pool === undefined ? game.abort(colour, now) : undefined;
        if (ending === undefined) socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
        else this.#finish(entry, ending);
        break;
      }
      case 'draw': {
        if (message.yes) {
          const answer = game.drawYes(colour, now);
          if (answer === undefined) socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
          else if (answer.kind === 'ended') this.#finish(entry, answer.ending);
          else this.#offersChanged(entry);
        } else if (game.drawNo(colour)) this.#offersChanged(entry);
        else socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
        break;
      }
      case 'takeback': {
        if (!message.yes) {
          if (game.takebackNo(colour, now)) this.#offersChanged(entry);
          else socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
          break;
        }
        // As lila's Takebacker: both players' preferences are read at the moment, and must both allow it.
        const ply = game.ply;
        entry.deciding = entry.deciding.then(async () => {
          entry.takebacks = await this.#takebacksAllowed(entry);
          const answer =
            entry.takebacks && game.ply === ply ? game.takebackYes(colour, this.#time.now()) : undefined;
          if (answer === undefined) socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
          else if (answer.kind === 'proposed') this.#offersChanged(entry);
          else {
            // Taken back: the game is saved, then both players are sent it whole, as lila reloads them.
            await this.#save(entry);
            for (const side of ['white', 'black'] as const)
              this.#sendTo(entry, side, this.#state(entry, side));
            this.#scheduleFlagCheck(entry);
          }
        });
        break;
      }
      case 'rematch': {
        if (message.yes) this.#wantsRematch(entry, colour, message.band, socket);
        else if (entry.rematch.offer !== undefined) this.#rematchChanged(entry, {});
        break;
      }
      case 'moretime': {
        const receiver = game.moreTime(colour, now);
        if (receiver === undefined) {
          socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
          break;
        }
        this.#broadcast(entry, {
          t: 'moretime',
          colour: receiver,
          seconds: MORE_TIME_CS / 100,
          clock: game.clockAt(now),
        });
        this.#saveSoon(entry);
        this.#scheduleFlagCheck(entry);
        break;
      }
      case 'threefold': {
        const ending = game.claimThreefold(now);
        if (ending === undefined) socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
        else this.#finish(entry, ending);
        break;
      }
      case 'resign': {
        const ending = game.resign(colour, now);
        if (ending === undefined) socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
        else this.#finish(entry, ending);
        break;
      }
    }
  }

  // A threefold repetition is claimed for a player who has asked for that, as lila's Drawer does after a
  // move: it reads both players' preferences, so it ends the game a moment after the move is told.
  #autoThreefold(entry: Entry): void {
    const { game } = entry;
    const ply = game.ply;
    const preferencesOf = this.#preferencesOf;
    entry.deciding = entry.deciding.then(async () => {
      const preferences = await Promise.all(
        (['white', 'black'] as const).map(async colour =>
          preferencesOf === undefined ? DEFAULT_PREFERENCES : await preferencesOf(game.players[colour]),
        ),
      );
      const now = this.#time.now();
      if (game.ply !== ply) return;
      const claimed = (['white', 'black'] as const).some((colour, index) =>
        game.claimsThreefoldFor(colour, preferences[index]?.autoThreefold ?? 'always', now),
      );
      const ending = claimed ? game.claimThreefold(now) : undefined;
      if (ending !== undefined) this.#finish(entry, ending);
    });
  }

  // The rematch button (P3-15): the first press offers, the opponent's accepts, as in lila. An
  // offer names a band, so a press for anything but the matching one is a new offer, never an agreement. Both are then
  // connected, so the new game's first-move timer never starts against someone who has left.
  #wantsRematch(entry: Entry, colour: Colour, band: Band, socket: PlayerSocket): void {
    const { game } = entry;
    const rematch = this.#rematch;
    // Queued, so that nothing said while a rematch is being set up can start a second.
    entry.deciding = entry.deciding.then(async () => {
      if (entry.rematch.gameId !== undefined) {
        socket.send({ t: 'rematch', ...entry.rematch });
        return;
      }
      const opponentHere = entry.sockets[other(colour)].size > 0;
      if (rematch === undefined || game.status !== 'finished' || game.pool === undefined || !opponentHere) {
        socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
        return;
      }
      const { offer } = entry.rematch;
      if (offer?.by !== other(colour) || offer.band !== matchingBand(band)) {
        this.#rematchChanged(entry, { offer: { by: colour, band } });
        return;
      }
      let gameId: string | undefined;
      try {
        gameId = await rematch(
          game.toRecord(),
          colour === 'white' ? { white: band, black: offer.band } : { white: offer.band, black: band },
        );
      } catch (error) {
        this.#log.error('a rematch failed', { game: game.id, ...errorFields(error) });
      }
      this.#rematchChanged(entry, gameId === undefined ? {} : { gameId });
      if (gameId === undefined) socket.send({ t: 'rejected', reason: 'notAllowed', ply: game.ply });
    });
  }

  #rematchChanged(entry: Entry, rematch: Rematch): void {
    // Once there is a new game, an offer withdrawn or lapsed late changes nothing.
    if (entry.rematch.gameId !== undefined) return;
    entry.rematch = rematch;
    this.#broadcast(entry, { t: 'rematch', ...rematch });
  }

  // Both players hear of an offer made, answered or lapsed. Offers are not saved: they live with the game in
  // memory, and a restart forgets them.
  #offersChanged(entry: Entry): void {
    const { drawOffer: draw, lastDrawOffer, takebackOffer: takeback } = entry.game;
    this.#broadcast(entry, {
      t: 'offers',
      ...(draw === undefined ? {} : { draw }),
      ...(lastDrawOffer === undefined ? {} : { lastDrawOffer }),
      ...(takeback === undefined ? {} : { takeback }),
    });
  }

  // Whether both players' preferences allow takebacks in this game, as lila's `isAllowedByPrefs`. Every game
  // is casual until rated games exist (Phase 3), so "in casual games only" allows them.
  async #takebacksAllowed(entry: Entry): Promise<boolean> {
    const preferencesOf = this.#preferencesOf;
    if (preferencesOf === undefined) return true;
    const rated = false;
    const both = await Promise.all([
      preferencesOf(entry.game.players.white),
      preferencesOf(entry.game.players.black),
    ]);
    return both.every(({ takeback }) => takeback === 'always' || (takeback === 'casual' && !rated));
  }

  // Flags are found by the server, not left to the clients (P2-07): a timer fires when the side to move
  // would be out of time, grace included, and checks again in case a move has arrived since.
  #scheduleFlagCheck(entry: Entry): void {
    entry.flagCheck?.cancel();
    const due = entry.game.flagCheckDueAt;
    if (due === undefined || this.#stopping) return;
    entry.flagCheck = this.#time.after(due - this.#time.now(), () => this.#checkFlag(entry));
  }

  #checkFlag(entry: Entry): void {
    const now = this.#time.now();
    if (entry.game.isOutOfTime(now)) this.#finish(entry, this.#timeRanOut(entry, now));
    else this.#scheduleFlagCheck(entry);
  }

  // The side to move is out of time. Just after a restart, with their last move made before it, the
  // clock ran out because the server was down, so lila aborts the game rather than flag it (P2-08).
  #timeRanOut(entry: Entry, now: number): Ending {
    const { game } = entry;
    const lastMove = game.lastMoveAt ?? game.createdAt;
    const justRestarted = now - this.#startedAt < RESTART_GRACE_MS && lastMove < this.#startedAt;
    return justRestarted ? game.abortAfterRestart(now) : game.flag(now);
  }

  // As lila's finisher: the result is saved, then (from Phase 4) the game is rated, then the end is
  // announced (D-03), and only then are the players told, with the move that ended it if there was one.
  #finish(entry: Entry, ending: Ending, lastMove?: ServerMessage): void {
    const { game } = entry;
    const now = this.#time.now();
    entry.flagCheck?.cancel();
    this.#log.info('game ended', { game: game.id, ...ending });
    const clock = game.clockAt(now);
    entry.unpublished.push(
      ending.status === 'aborted'
        ? {
            type: 'game.aborted',
            gameId: game.id,
            ...(game.pool === undefined ? {} : { pairing: pairingOf(game.pool) }),
            at: now,
          }
        : {
            type: 'game.finished',
            gameId: game.id,
            players: game.players,
            result: ending.result,
            termination: ending.termination,
            moveCount: game.ply,
            clock: { remaining: { white: clock.white, black: clock.black }, history: game.clockHistory },
            positionId: game.pool?.positionId ?? null,
            ...(game.pool === undefined ? {} : { pairing: pairingOf(game.pool) }),
            at: now,
          },
    );
    void this.#save(entry).then(() => {
      if (lastMove !== undefined) this.#broadcast(entry, lastMove);
      this.#broadcast(entry, { t: 'end', ...ending, clock });
      this.#forgetIfDone(entry);
    });
  }

  // Moves are saved within the delay of the first one not yet saved, so a crash loses at most that much.
  #saveSoon(entry: Entry): void {
    entry.saveTimer ??= this.#time.after(this.#saveDelayMs, () => void this.#save(entry));
  }

  /**
   * Saves the game as it stands now, after any save already under way. A failed save is retried later;
   * the returned promise settles either way, so the players are still told and play goes on.
   */
  #save(entry: Entry): Promise<void> {
    entry.saveTimer?.cancel();
    entry.saveTimer = undefined;
    const record = entry.game.toRecord();
    const events = entry.unpublished.splice(0);
    entry.saving = entry.saving.then(async () => {
      try {
        await this.#store.update(record);
      } catch (error) {
        this.#log.error('saving a game failed; retrying', { game: record.id, ...errorFields(error) });
        // The events wait for the retry, which saves this state or a later one.
        entry.unpublished.unshift(...events);
        if (!this.#stopping) this.#saveSoon(entry);
        return;
      }
      for (const event of events) this.#bus.publish(event);
    });
    return entry.saving;
  }

  // A game that is over and that nobody is watching leaves memory; it can be loaded again if wanted.
  #forgetIfDone(entry: Entry): void {
    const watched = entry.sockets.white.size + entry.sockets.black.size > 0;
    const waiting = entry.saveTimer !== undefined || entry.unpublished.length > 0;
    if (entry.game.status !== 'started' && !watched && !waiting) {
      this.#games.delete(entry.game.id);
    }
  }

  #state(entry: Entry, colour: Colour): ServerMessage {
    const view = entry.game.view(this.#time.now());
    const { rematch } = entry;
    const game: GameView = {
      ...view,
      ...(entry.takebacks ? {} : { takebacks: false as const }),
      ...(rematch.offer === undefined && rematch.gameId === undefined ? {} : { rematch }),
    };
    return { t: 'state', you: colour, game, opponent: this.#statusOf(entry, other(colour)) };
  }

  // Whether a player is connected, and if not, when their opponent may claim the game.
  #statusOf(entry: Entry, colour: Colour): OpponentStatus {
    const since = entry.offlineSince[colour];
    if (since === undefined) return { connected: true };
    if (entry.game.status !== 'started') return { connected: false };
    return { connected: false, claimableAt: since + entry.game.goneAfterMs(colour) };
  }

  #sendTo(entry: Entry, colour: Colour, message: ServerMessage): void {
    for (const socket of entry.sockets[colour]) socket.send(message);
  }

  #broadcast(entry: Entry, message: ServerMessage): void {
    for (const socket of [...entry.sockets.white, ...entry.sockets.black]) socket.send(message);
  }
}

function pairingOf({ pairingId, positionId }: PoolStart): GamePairing {
  return { pairingId, positionId };
}
