// Challenge links as kept (P2-13): PostgreSQL in the live server, memory in tests, one contract
// (testing/challenges-contract.ts).

import type { Band, ClockSettings } from '@off-book/protocol';

export interface Challenge {
  readonly id: string;
  readonly creatorId: string;
  readonly clock: ClockSettings;
  /** The creator's band and side. */
  readonly band: Band;
  readonly status: 'open' | 'accepted' | 'cancelled';
  readonly acceptedBy: string | null;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface ChallengeStore {
  insert(challenge: Challenge): Promise<'inserted' | 'duplicateId'>;
  load(id: string): Promise<Challenge | undefined>;
  /** Takes an open, unexpired challenge for `userId`; false if someone else got there first, or it lapsed. */
  accept(id: string, userId: string, now: number): Promise<boolean>;
  /** Withdraws a challenge that is open or accepted: its creator may, and whoever accepted it. */
  cancel(id: string, userId: string): Promise<boolean>;
}
