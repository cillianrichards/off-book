// Challenge links in memory, for tests; the same contract as PostgreSQL's (testing/challenges-contract.ts).

import type { Challenge, ChallengeStore } from '../challenges/index.ts';

export class MemoryChallengeStore implements ChallengeStore {
  readonly #challenges = new Map<string, Challenge>();

  async insert(challenge: Challenge): Promise<'inserted' | 'duplicateId'> {
    if (this.#challenges.has(challenge.id)) return 'duplicateId';
    this.#challenges.set(challenge.id, challenge);
    return 'inserted';
  }

  async load(id: string): Promise<Challenge | undefined> {
    return this.#challenges.get(id);
  }

  async accept(id: string, userId: string, now: number): Promise<boolean> {
    const challenge = this.#challenges.get(id);
    if (challenge === undefined || challenge.status !== 'open' || challenge.expiresAt <= now) return false;
    if (challenge.creatorId === userId) return false;
    this.#challenges.set(id, { ...challenge, status: 'accepted', acceptedBy: userId });
    return true;
  }

  async cancel(id: string, userId: string): Promise<boolean> {
    const challenge = this.#challenges.get(id);
    if (challenge === undefined || challenge.status === 'cancelled') return false;
    if (challenge.creatorId !== userId && challenge.acceptedBy !== userId) return false;
    this.#challenges.set(id, { ...challenge, status: 'cancelled', acceptedBy: null });
    return true;
  }
}
