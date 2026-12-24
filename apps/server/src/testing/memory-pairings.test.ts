import { describe } from 'node:test';

import { MemoryPairingStore } from './memory-pairings.ts';
import { pairingsContract } from './pairings-contract.ts';

describe('MemoryPairingStore keeps the pairing store contract', () => {
  const store = new MemoryPairingStore();
  pairingsContract(
    () => store,
    () => ({ users: ['alice', 'bob'], positions: ['1', '2', '3'] }),
  );
});
