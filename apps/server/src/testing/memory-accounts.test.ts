import { describe } from 'node:test';

import { accountsContract } from './accounts-contract.ts';
import { MemoryAccountStore } from './memory-accounts.ts';

describe('MemoryAccountStore keeps the account store contract', () => {
  const store = new MemoryAccountStore();
  accountsContract(() => store, new Set());
});
