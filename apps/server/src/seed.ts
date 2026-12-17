// `pnpm db:seed` (P2-20): makes the development seed's test users in the local database, and checks the
// fixture of starting positions the local challenge form offers. Safe to run again: users already there
// are left alone. Refuses any database that is not on this machine.

import pg from 'pg';

import { newUserId, PostgresAccountStore } from './accounts/index.ts';
import { isLocalDatabase, readFixture, TEST_HANDLES } from './dev-seed.ts';

const url = process.env.DATABASE_URL;
if (url === undefined || url === '') {
  console.error('Set DATABASE_URL to the local stack, as .env.example shows.');
  process.exit(1);
}
if (!isLocalDatabase(url)) {
  console.error('The seed writes only to a database on this machine.');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url });
const store = new PostgresAccountStore(pool);
try {
  for (const handle of TEST_HANDLES) {
    if ((await store.userByHandle(handle)) !== undefined) {
      console.log(`${handle}: already there`);
      continue;
    }
    const created = await store.createUser({ id: newUserId(), handle, email: null, createdAt: Date.now() });
    console.log(`${handle}: ${created}`);
  }
  const positions = await readFixture();
  const balanced = positions.filter(position => position.band === 'balanced').length;
  console.log(
    `${positions.length} fixture positions (${balanced} Balanced, ${positions.length - balanced} Better or Worse), offered by the challenge form's "Random position" while development sign-in is on.`,
  );
  console.log('No pool is published yet; once P3-04 publishes pool v1, the seed loads it too.');
} finally {
  await pool.end();
}
