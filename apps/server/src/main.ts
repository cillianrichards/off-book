// Starts the live server: `pnpm --filter @off-book/server start`, with DATABASE_URL set (see run.ts).
// Players sign in with Lichess (P2-02) and are known by their session cookie.

import { run } from './run.ts';

await run({});
