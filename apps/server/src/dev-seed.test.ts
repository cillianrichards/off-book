import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkHandle } from './accounts/index.ts';
import { isLocalDatabase, TEST_HANDLES } from './dev-seed.ts';

test('the test users have handles the development sign-in accepts', () => {
  for (const handle of TEST_HANDLES) assert.ok(checkHandle(handle).ok, handle);
});

test('the seed writes only to a database on this machine', () => {
  assert.ok(isLocalDatabase('postgres://off_book@localhost:5432/off_book'));
  assert.ok(isLocalDatabase('postgres://off_book@127.0.0.1:55432/off_book'));
  assert.equal(isLocalDatabase('postgres://off_book@offbook.postgres.database.azure.com/off_book'), false);
});
