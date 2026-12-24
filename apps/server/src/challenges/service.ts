// Challenge links (P2-13, P3-12): a player makes a link with a time-control preset and their band and side;
// whoever opens it first and accepts plays them. Once both are on the challenge's page a pairing opens, under
// the challenge's id, with a position drawn from the pool, so the address shows the challenge and then
// whichever of the pairing's games is being played. Nothing is drawn or timed before then, so nobody is
// charged for being away, and neither can study the position while the other is still to come.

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

/** How long a challenge stays open, and how long its players then have to meet. */
export const CHALLENGE_MS = 24 * 60 * 60 * 1000;

/** A player is on the challenge's page if it said so this recently; it says so every second. */
export const PRESENT_MS = 5000;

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
  | { readonly ok: true; readonly challenge: ChallengeView }
  | { readonly ok: false; readonly error: 'notFound' | 'own' | 'gone' };

export class Challenges {
  readonly #options: ChallengesOptions;
  /** When each player of an accepted challenge last said they were on its page. */
  readonly #present = new Map<string, Map<string, number>>();
  /** The last piece of work on each challenge, so that it is never started twice, or while withdrawn. */
  readonly #queues = new Map<string, Promise<unknown>>();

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

  /** The challenge once any work in hand on it is done, so a game being started is seen whole. */
  view(id: string): Promise<ChallengeView | undefined> {
    return this.#inTurn(id, () => this.#view(id));
  }

  async #view(id: string): Promise<ChallengeView | undefined> {
    const challenge = await this.#options.store.load(id);
    if (challenge === undefined) return undefined;
    const handle = (await this.#options.handleOf(challenge.creatorId)) ?? 'unknown';
    const { pairings, time } = this.#options;
    const { acceptedBy } = challenge;
    const gameId = acceptedBy === null ? undefined : await pairings.gameOf(id);
    let status: ChallengeView['status'] = challenge.status;
    if (acceptedBy !== null && gameId === undefined && (await pairings.taken(id))) status = 'failed';
    else if (status !== 'cancelled' && gameId === undefined && challenge.expiresAt <= time.now())
      status = 'expired';
    return {
      id: challenge.id,
      creator: { id: challenge.creatorId, handle },
      clock: challenge.clock,
      band: challenge.band,
      status,
      expiresAt: challenge.expiresAt,
      ...(acceptedBy === null
        ? {}
        : {
            acceptor: { id: acceptedBy, handle: (await this.#options.handleOf(acceptedBy)) ?? 'unknown' },
          }),
      ...(gameId === undefined ? {} : { gameId }),
    };
  }

  /** Takes the challenge for this player. The game waits for both players to `arrive`. */
  async accept(id: string, userId: string): Promise<Accepted> {
    const { store, time } = this.#options;
    const challenge = await store.load(id);
    if (challenge === undefined) return { ok: false, error: 'notFound' };
    if (challenge.creatorId === userId) return { ok: false, error: 'own' };
    if (!(await store.accept(id, userId, time.now()))) return { ok: false, error: 'gone' };
    return { ok: true, challenge: (await this.view(id))! };
  }

  /**
   * A player has the challenge's page in front of them. Once both do, the game starts. Anyone else, or an
   * arrival before the challenge is accepted, changes nothing.
   */
  arrive(id: string, userId: string): Promise<ChallengeView | undefined> {
    return this.#inTurn(id, async () => {
      const { store, pairings, time, log } = this.#options;
      const challenge = await store.load(id);
      const now = time.now();
      if (
        challenge === undefined ||
        challenge.acceptedBy === null ||
        challenge.expiresAt <= now ||
        (userId !== challenge.creatorId && userId !== challenge.acceptedBy) ||
        (await pairings.taken(id))
      )
        return this.#view(id);

      this.#forgetAbsent(now);
      const here = this.#present.get(id) ?? new Map<string, number>();
      this.#present.set(id, here.set(userId, now));
      if (here.has(challenge.creatorId) && here.has(challenge.acceptedBy)) {
        this.#present.delete(id);
        const opened = await pairings.open({
          id,
          creator: { userId: challenge.creatorId, band: challenge.band },
          taker: challenge.acceptedBy,
          clock: challenge.clock,
        });
        // With nothing drawn, both pages keep saying they are there, which tries again.
        if (!opened) log.error('an accepted challenge could not start its game', { challenge: id });
      }
      return this.#view(id);
    });
  }

  /** Withdraws the challenge, unless its game has started. */
  cancel(id: string, userId: string): Promise<boolean> {
    return this.#inTurn(id, async () => {
      if (await this.#options.pairings.taken(id)) return false;
      return this.#options.store.cancel(id, userId);
    });
  }

  #forgetAbsent(now: number): void {
    for (const [id, here] of this.#present) {
      for (const [userId, at] of here) if (now - at > PRESENT_MS) here.delete(userId);
      if (here.size === 0) this.#present.delete(id);
    }
  }

  #inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const result = (this.#queues.get(id) ?? Promise.resolve()).then(work);
    const settled = result.then(
      () => {},
      () => {},
    );
    this.#queues.set(id, settled);
    void settled.then(() => {
      if (this.#queues.get(id) === settled) this.#queues.delete(id);
    });
    return result;
  }
}
