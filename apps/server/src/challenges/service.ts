// Challenge links (P2-13, P3-12): a player makes a link with a time-control preset and their band and side;
// whoever opens it first and accepts plays them. Accepting opens a pairing, under the challenge's id, with
// a position drawn from the pool, so the address shows the challenge and then whichever of the pairing's
// games is being played.

import { type Band, type ChallengeView, type ClockSettings, TIME_CONTROL_PRESETS } from '@off-book/protocol';

import { newGameId } from '../game/index.ts';
import type { Log } from '../log.ts';
import type { Time } from '../time.ts';
import type { Challenge, ChallengeStore } from './store.ts';

/** What challenges need of pairings and the pool, so that neither is imported here. */
export interface ChallengePairings {
  /** Whether the pool has a position for this band: false until a pool is loaded. */
  canDraw(band: Band): Promise<boolean>;
  /** Whether a game or a pairing already has this id. */
  taken(id: string): Promise<boolean>;
  /** Pairs the two players and shows them a first position; false if that could not be done. */
  open(request: {
    readonly id: string;
    readonly creator: { readonly userId: string; readonly band: Band };
    readonly taker: string;
    readonly clock: ClockSettings;
  }): Promise<boolean>;
  /** The id of the game the pairing is playing, or last played. */
  gameOf(id: string): Promise<string | undefined>;
}

/** How long a challenge stays open. */
export const CHALLENGE_MS = 24 * 60 * 60 * 1000;

export interface ChallengesOptions {
  readonly store: ChallengeStore;
  readonly pairings: ChallengePairings;
  readonly time: Time;
  readonly log: Log;
  /** A player's handle, for showing who made a challenge. */
  readonly handleOf: (userId: string) => Promise<string | undefined>;
}

export interface NewChallenge {
  readonly clock: ClockSettings;
  readonly band: Band;
}

export type Made =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly error: 'clock' | 'band' | 'pool'; readonly message: string };

export type Accepted =
  | { readonly ok: true; readonly gameId: string }
  | { readonly ok: false; readonly error: 'notFound' | 'own' | 'gone' | 'failed' };

export class Challenges {
  readonly #options: ChallengesOptions;

  constructor(options: ChallengesOptions) {
    this.#options = options;
  }

  async create(creatorId: string, input: NewChallenge): Promise<Made> {
    const preset = TIME_CONTROL_PRESETS.find(
      clock =>
        clock.initialSeconds === input.clock.initialSeconds &&
        clock.incrementSeconds === input.clock.incrementSeconds,
    );
    if (preset === undefined)
      return { ok: false, error: 'clock', message: 'Choose one of the time-control presets.' };
    if (!['balanced', 'better', 'worse'].includes(input.band))
      return { ok: false, error: 'band', message: 'Choose Balanced, Better or Worse.' };
    const { store, pairings, time, log } = this.#options;
    if (!(await pairings.canDraw(input.band)))
      return { ok: false, error: 'pool', message: 'No positions are loaded yet.' };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const id = newGameId();
      // The pairing takes this id, and a game's address must not already be in use.
      if (await pairings.taken(id)) continue;
      const now = time.now();
      const challenge: Challenge = {
        id,
        creatorId,
        clock: { ...preset },
        band: input.band,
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
    const gameId =
      challenge.status === 'accepted' ? await this.#options.pairings.gameOf(challenge.id) : undefined;
    return {
      id: challenge.id,
      creator: { id: challenge.creatorId, handle },
      clock: challenge.clock,
      band: challenge.band,
      status: expired ? 'expired' : challenge.status,
      expiresAt: challenge.expiresAt,
      ...(gameId === undefined ? {} : { gameId }),
    };
  }

  async accept(id: string, userId: string): Promise<Accepted> {
    const { store, pairings, time, log } = this.#options;
    const challenge = await store.load(id);
    if (challenge === undefined) return { ok: false, error: 'notFound' };
    if (challenge.creatorId === userId) return { ok: false, error: 'own' };
    if (!(await store.accept(id, userId, time.now()))) return { ok: false, error: 'gone' };
    const opened = await pairings.open({
      id,
      creator: { userId: challenge.creatorId, band: challenge.band },
      taker: userId,
      clock: challenge.clock,
    });
    const gameId = opened ? await pairings.gameOf(id) : undefined;
    if (gameId === undefined) {
      log.error('an accepted challenge could not start its game', { challenge: id });
      return { ok: false, error: 'failed' };
    }
    return { ok: true, gameId };
  }

  async cancel(id: string, userId: string): Promise<boolean> {
    return this.#options.store.cancel(id, userId);
  }
}
