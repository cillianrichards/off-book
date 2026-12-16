import { describe } from 'node:test';

import { challengesContract } from './challenges-contract.ts';
import { MemoryChallengeStore } from './memory-challenges.ts';

describe('MemoryChallengeStore keeps the challenge store contract', () => {
  const store = new MemoryChallengeStore();
  challengesContract(() => store, ['creator', 'taker', 'other'], new Set());
});
