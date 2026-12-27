// Starts the live server in this process and stops it cleanly on SIGTERM or SIGINT (P2-08): games are
// saved, with lila's shutdown allowance, before the WebSockets close. It listens before it loads any game,
// and loads them only once it holds the live-games lock (P2-26), so a deploy hands games over safely.
//
// Environment:
//   DATABASE_URL   the PostgreSQL to save games in, at the latest migration (required)
//   PORT           the port to listen on (default 8080)
//   OFF_BOOK_CLIENT_DIR  the client's built bundle, served alongside the API (optional; deployments set it)
//   OFF_BOOK_PUBLIC_URL  the site's own address, which Lichess sends players back to after signing in;
//                        on Container Apps it is worked out from the platform's variables, and locally it
//                        defaults to http://localhost:PORT (use the Vite address when developing the client)
//   LICHESS_URL    Lichess, for signing in (default https://lichess.org)
//   OFF_BOOK_DEV_SIGN_IN=1  the development sign-in for test users, honoured only on localhost (P2-20)

import pg from 'pg';

import {
  accountRoutes,
  devSignInAllowed,
  HttpLichessApi,
  newUserId,
  PostgresAccountStore,
  sessionAuthenticate,
  SignIn,
} from './accounts/index.ts';
import { challengePairings, pairAgain } from './challenge-pairings.ts';
import { revealRoutes } from './reveal.ts';
import { Bus } from './bus.ts';
import { challengeRoutes, Challenges, PostgresChallengeStore } from './challenges/index.ts';
import { type GameEvent, GameService, PostgresGameStore } from './game/index.ts';
import { findPosition, PostgresCatalogue, positionRoutes } from './catalogue/index.ts';
import { PostgresLiveGamesLock } from './live-games-lock.ts';
import { errorFields, jsonLog as log } from './log.ts';
import {
  connectPairings,
  drawPosition,
  pairingGames,
  PairingService,
  PostgresPairingStore,
} from './pairing/index.ts';
import { type Authenticate, startServer } from './server.ts';
import { realTime } from './time.ts';

export interface RunOptions {
  /** Who a request belongs to; by session cookie unless a test says otherwise. */
  readonly authenticate?: Authenticate;
  readonly saveDelayMs?: number;
}

/** The site's own address: set outright, or the Container App's own, or this machine's. */
export function publicUrlFromEnvironment(port: number, environment: NodeJS.ProcessEnv = process.env): string {
  const set = environment.OFF_BOOK_PUBLIC_URL;
  if (set !== undefined && set !== '') return new URL(set).origin;
  const { CONTAINER_APP_NAME: app, CONTAINER_APP_ENV_DNS_SUFFIX: suffix } = environment;
  if (app !== undefined && app !== '' && suffix !== undefined && suffix !== '')
    return `https://${app}.${suffix}`;
  return `http://localhost:${port}`;
}

function portFromEnvironment(): number {
  const text = process.env.PORT ?? '8080';
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > 65_535) throw new Error(`PORT must be a port number, not "${text}".`);
  return port;
}

// A player is told only whether it is the limit that stops them.
const refused = (refusal: string | undefined) =>
  refusal === undefined ? undefined : refusal === 'abortLimit' ? 'abortLimit' : 'notAllowed';

export async function run(options: RunOptions): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl === '')
    throw new Error('Set DATABASE_URL (see .env.example).');
  const port = portFromEnvironment();

  const pool = new pg.Pool({ connectionString: databaseUrl });
  // An idle connection that fails is replaced by the pool; without a listener the error would crash us.
  pool.on('error', error => log.warn('database connection lost', errorFields(error)));
  const accounts = new PostgresAccountStore(pool);
  const bus = new Bus<GameEvent>(log);
  const pairingStore = new PostgresPairingStore(pool);
  const catalogue = new PostgresCatalogue(pool);
  const position = findPosition(pool);
  const games: GameService = new GameService({
    time: realTime,
    log,
    store: new PostgresGameStore(pool),
    // Pairings listen; rating (Phase 4) and fair play (Phase 5) will too.
    bus,
    pairedAbort: ({ pairingId, positionId }, userId) =>
      pairings.abort(pairingId, positionId, userId).then(refused),
    rematch: (game, bands) => pairAgain(game, bands, pairUp),
    ...(options.saveDelayMs === undefined ? {} : { saveDelayMs: options.saveDelayMs }),
    waitForResume: true,
    preferencesOf: userId => accounts.preferences(userId),
  });
  const pairings: PairingService = new PairingService({
    time: realTime,
    log,
    store: pairingStore,
    counts: accounts,
    games: pairingGames(games, position),
    redraw: players => drawPosition(players, { catalogue, store: pairingStore }),
    waitForResume: true,
  });
  connectPairings(bus, pairings, log);
  const pairUp = challengePairings({ pairings, store: pairingStore, games, catalogue });
  const publicUrl = publicUrlFromEnvironment(port);
  const lichessUrl = process.env.LICHESS_URL ?? 'https://lichess.org';
  const signIn = new SignIn({
    store: accounts,
    lichess: new HttpLichessApi(lichessUrl),
    publicUrl,
    time: realTime,
    log,
    newUserId,
  });
  const authenticate = options.authenticate ?? sessionAuthenticate(signIn);
  const challenges = new Challenges({
    store: new PostgresChallengeStore(pool),
    pairings: pairUp,
    time: realTime,
    log,
    handleOf: async userId => (await accounts.userById(userId))?.handle,
  });
  const devSignIn = devSignInAllowed(process.env.OFF_BOOK_DEV_SIGN_IN, publicUrl);
  if (devSignIn) log.warn('development sign-in is on: anyone here can sign in as any test user');

  const clientDir = process.env.OFF_BOOK_CLIENT_DIR;
  const server = await startServer({
    port,
    games,
    authenticate,
    log,
    routes: [
      accountRoutes({
        signIn,
        store: accounts,
        publicUrl,
        lichessUrl,
        devSignIn,
        newUserId,
        now: () => realTime.now(),
      }),
      challengeRoutes(challenges, authenticate, publicUrl),
      positionRoutes(position),
      revealRoutes({
        games,
        pairings,
        consecutiveAborts: userIds => accounts.consecutiveAborts(userIds),
        authenticate,
        time: realTime,
      }),
    ],
    handleOf: async userId => (await accounts.userById(userId))?.handle,
    publicUrl,
    ...(clientDir === undefined || clientDir === '' ? {} : { clientDir }),
  });
  log.info('listening', { port: server.port });

  // Hand-over (P2-26, D-23): listening already, so the host's health check passes and a deploy stops the
  // old process; this one loads the live games only once the old one has saved them and let go.
  const lock = new PostgresLiveGamesLock({ connectionString: databaseUrl, log });
  const waiting = new AbortController();
  let acquiring: Promise<boolean> = Promise.resolve(false);

  let stopping = false;
  const stop = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log.info('stopping', { signal });
    waiting.abort();
    try {
      await acquiring.catch(() => false);
      // No first-move timer may fire while games are being saved.
      await pairings.stop();
      await games.shutdown();
      await pairings.stop();
      // Saved: let the next process take the games before this one finishes closing.
      await lock.release();
      await server.close();
      await pool.end();
      log.info('stopped');
    } catch (error) {
      log.error('stop failed', errorFields(error));
      process.exitCode = 1;
    }
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));

  // Another process may hold the games once this one's lock is gone, so it must not save another move.
  void lock.lost.then(error => {
    log.error('lost the live games; stopping without saving', errorFields(error));
    process.exit(1);
  });

  acquiring = lock.acquire(waiting.signal);
  if ((await acquiring) && !stopping) {
    await games.resume();
    await pairings.resume();
  }
}
