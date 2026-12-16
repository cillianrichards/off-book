// Challenge links (P2-13): a player makes a link with a starting position, a time-control preset and their
// colour; whoever opens it first and accepts plays them. The game takes the challenge's id, as in lila, so
// the same address shows the challenge and then the game. Until the pool exists the position is any FEN
// Lichess would accept for a friend challenge; from Phase 3 it is drawn from the pool (P3-12).

import { randomInt } from 'node:crypto';

import {
  type ChallengeColour,
  type ChallengeView,
  type ClockSettings,
  TIME_CONTROL_PRESETS,
} from '@off-book/protocol';
import { readStartFen, STANDARD_FEN } from '@off-book/rules';

import { type GameService, newGameId } from '../game/index.ts';
import type { Log } from '../log.ts';
import type { Time } from '../time.ts';
import type { Challenge, ChallengeStore } from './store.ts';

/** How long a challenge stays open. */
export const CHALLENGE_MS = 24 * 60 * 60 * 1000;

export interface ChallengesOptions {
  readonly store: ChallengeStore;
  readonly games: GameService;
  readonly time: Time;
  readonly log: Log;
  /** A player's handle, for showing who made a challenge. */
  readonly handleOf: (userId: string) => Promise<string | undefined>;
  /** Settles a random colour: true means the creator has White. */
  readonly coin?: () => boolean;
}

export interface NewChallenge {
  readonly fen?: string;
  readonly clock: ClockSettings;
  readonly colour: ChallengeColour;
}

export type Made =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly error: 'fen' | 'clock' | 'colour'; readonly message: string };

export type Accepted =
  | { readonly ok: true; readonly gameId: string }
  | { readonly ok: false; readonly error: 'notFound' | 'own' | 'gone' };

export class Challenges {
  readonly #options: ChallengesOptions;

  constructor(options: ChallengesOptions) {
    this.#options = options;
  }

  async create(creatorId: string, input: NewChallenge): Promise<Made> {
    const start = readStartFen(input.fen === undefined || input.fen.trim() === '' ? STANDARD_FEN : input.fen);
    if (!start.ok) return { ok: false, error: 'fen', message: start.error };
    const preset = TIME_CONTROL_PRESETS.find(
      clock =>
        clock.initialSeconds === input.clock.initialSeconds &&
        clock.incrementSeconds === input.clock.incrementSeconds,
    );
    if (preset === undefined)
      return { ok: false, error: 'clock', message: 'Choose one of the time-control presets.' };
    if (!['white', 'black', 'random'].includes(input.colour)) {
      return { ok: false, error: 'colour', message: 'Choose white, black or random.' };
    }
    const { store, games, time, log } = this.#options;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const id = newGameId();
      // The game will take this id, so it must not belong to a game already.
      if ((await games.record(id)) !== undefined) continue;
      const now = time.now();
      const challenge: Challenge = {
        id,
        creatorId,
        initialFen: start.fen,
        clock: { ...preset },
        colour: input.colour,
        status: 'open',
        acceptedBy: null,
        createdAt: now,
        expiresAt: now + CHALLENGE_MS,
      };
      if ((await store.insert(challenge)) === 'duplicateId') continue;
      log.info('challenge created', { challenge: id });
      return { ok: true, id };
    }
    throw new Error('Could not find an unused challenge id');
  }

  async view(id: string): Promise<ChallengeView | undefined> {
    const challenge = await this.#options.store.load(id);
    if (challenge === undefined) return undefined;
    const handle = (await this.#options.handleOf(challenge.creatorId)) ?? 'unknown';
    const expired = challenge.status === 'open' && challenge.expiresAt <= this.#options.time.now();
    return {
      id: challenge.id,
      creator: { id: challenge.creatorId, handle },
      initialFen: challenge.initialFen,
      clock: challenge.clock,
      colour: challenge.colour,
      status: expired ? 'expired' : challenge.status,
      expiresAt: challenge.expiresAt,
    };
  }

  async accept(id: string, userId: string): Promise<Accepted> {
    const { store, games, time, log } = this.#options;
    const challenge = await store.load(id);
    if (challenge === undefined) return { ok: false, error: 'notFound' };
    if (challenge.creatorId === userId) return { ok: false, error: 'own' };
    if (!(await store.accept(id, userId, time.now()))) return { ok: false, error: 'gone' };
    const coin = this.#options.coin ?? (() => randomInt(2) === 0);
    const creatorWhite = challenge.colour === 'white' || (challenge.colour === 'random' && coin());
    const created = await games.create({
      id,
      white: creatorWhite ? challenge.creatorId : userId,
      black: creatorWhite ? userId : challenge.creatorId,
      initialFen: challenge.initialFen,
      clock: challenge.clock,
    });
    if (!created.ok) {
      // Everything was checked when the challenge was made, so this is a fault, not a player's mistake.
      log.error('an accepted challenge could not start its game', { challenge: id, error: created.error });
      throw new Error(created.error);
    }
    return { ok: true, gameId: created.id };
  }

  async cancel(id: string, userId: string): Promise<boolean> {
    return this.#options.store.cancel(id, userId);
  }
}
