// The live server's network edge (P2-05): one Node.js process serving the HTTP API and the game
// WebSocket. Everything behind it is a module boundary inside the same process.
//
// HTTP:      GET /health              liveness, for the host's probes
//            GET /api/games/:id       a game as anyone may see it
//            GET /api/games/:id/pgn   the game as PGN, from its starting FEN (P2-18)
// WebSocket: /play/:id                a player's connection to their game, as lila's round socket is
// Anything else is the client's bundle, when the server is given one (P2-01).

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

import { type RawData, type WebSocket, WebSocketServer } from 'ws';

import { type ClientFiles, clientFiles } from './client-files.ts';
import { json, type Routes } from './http.ts';
import { GAME_ID, type GameService, gamePgn, type PlayerSocket } from './game/index.ts';
import { errorFields, type Log } from './log.ts';

/**
 * Works out which Off Book user made a request, or undefined if none. Sign-in arrives with P2-02; until
 * then the live entry point identifies no one.
 */
export type Authenticate = (request: IncomingMessage) => Promise<string | undefined>;

const REFUSALS = {
  notFound: [404, 'Not Found'],
  notAPlayer: [403, 'Forbidden'],
  unavailable: [503, 'Service Unavailable'],
} as const satisfies Record<string, readonly [number, string]>;

export interface ServerOptions {
  readonly port: number;
  readonly host?: string;
  readonly games: GameService;
  readonly authenticate: Authenticate;
  readonly log: Log;
  /** How often to ping each WebSocket; one that has not answered the previous ping is dropped. */
  readonly heartbeatMs?: number;
  /** The client's built bundle, served at every address the API does not use; none in development. */
  readonly clientDir?: string;
  /** Modules' own addresses, such as sign-in and challenges, tried before the game API's. */
  readonly routes?: readonly Routes[];
  /** A player's handle, for naming them in a PGN (P2-18); their id if there is none. */
  readonly handleOf?: (userId: string) => Promise<string | undefined>;
  /** The site's own address, for a PGN's `Site` tag. */
  readonly publicUrl?: string;
}

export interface RunningServer {
  readonly port: number;
  /** Stops accepting connections and closes every WebSocket, telling clients the server is restarting. */
  close(): Promise<void>;
}

// Close code 1012, "service restart": the client should reconnect.
const SERVICE_RESTART = 1012;
// A move intent is a few dozen bytes; anything near this limit is not a client of ours.
const MAX_MESSAGE_BYTES = 4096;

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { games, authenticate, log } = options;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const alive = new WeakSet<WebSocket>();
  const client = options.clientDir === undefined ? undefined : clientFiles(options.clientDir);

  const http = createServer((request, response) => {
    handleHttp(request, response, games, client, options).catch((error: unknown) => {
      log.error('http request failed', { url: request.url, ...errorFields(error) });
      if (!response.headersSent) json(response, 500, { error: 'Internal error' });
      else response.destroy();
    });
  });

  http.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    upgrade(request, socket, head).catch((error: unknown) => {
      log.error('websocket upgrade failed', { url: request.url, ...errorFields(error) });
      refuse(socket, 500, 'Internal Server Error');
    });
  });

  async function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const match = /^\/play\/([^/]+)$/.exec(pathOf(request));
    const gameId = match?.[1];
    if (gameId === undefined || !GAME_ID.test(gameId)) return refuse(socket, 404, 'Not Found');
    const userId = await authenticate(request);
    if (userId === undefined) return refuse(socket, 401, 'Unauthorized');
    const joined = await games.join(gameId, userId);
    if (!joined.ok) {
      const [status, text] = REFUSALS[joined.error];
      return refuse(socket, status, text);
    }

    sockets.handleUpgrade(request, socket, head, ws => {
      alive.add(ws);
      ws.on('pong', () => alive.add(ws));
      const player: PlayerSocket = {
        send: message => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
        },
        close: (code, reason) => ws.close(code, reason),
      };
      const connection = joined.attach(player);
      ws.on('message', (data, isBinary) => {
        if (isBinary) player.send({ t: 'rejected', reason: 'badMessage' });
        else connection.receive(textOf(data));
      });
      ws.on('close', () => connection.closed());
      ws.on('error', error => log.warn('websocket error', { game: gameId, ...errorFields(error) }));
    });
  }

  // A connection that drops without closing never fires 'close'; pinging finds it.
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, options.heartbeatMs ?? 30_000);

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port, options.host, () => {
      http.off('error', reject);
      resolve();
    });
  });

  return {
    port: (http.address() as AddressInfo).port,
    async close() {
      clearInterval(heartbeat);
      for (const ws of sockets.clients) ws.close(SERVICE_RESTART, 'Server restarting');
      const closed = new Promise<void>(resolve => http.close(() => resolve()));
      http.closeAllConnections();
      await closed;
    },
  };
}

async function handleHttp(
  request: IncomingMessage,
  response: ServerResponse,
  games: GameService,
  client: ClientFiles | undefined,
  options: ServerOptions,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://off-book.invalid');
  for (const route of options.routes ?? []) if (await route(request, response, url)) return;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    return json(response, 405, { error: 'Method not allowed' });
  }
  const path = pathOf(request);
  // Healthy while still waiting for the live games, so a deploy's hand-over can stop the old process (D-23).
  if (path === '/health')
    return json(response, 200, { status: 'ok', games: games.ready ? 'ready' : 'waiting' });
  const game = /^\/api\/games\/([^/]+)$/.exec(path)?.[1];
  if (game !== undefined && GAME_ID.test(game)) {
    const view = await games.view(game);
    return view === undefined ? json(response, 404, { error: 'No such game' }) : json(response, 200, view);
  }
  const pgnOf = /^\/api\/games\/([^/]+)\/pgn$/.exec(path)?.[1];
  if (pgnOf !== undefined && GAME_ID.test(pgnOf)) {
    const record = await games.record(pgnOf);
    if (record === undefined) return json(response, 404, { error: 'No such game' });
    // Players by their handles (P2-02), and the game by its page, which is at its id.
    const nameOf = async (id: string) => (await options.handleOf?.(id)) ?? id;
    const text = gamePgn(record, {
      names: { white: await nameOf(record.players.white), black: await nameOf(record.players.black) },
      ...(options.publicUrl === undefined ? {} : { site: `${options.publicUrl}/${record.id}` }),
    });
    response.writeHead(200, {
      'Content-Type': 'application/x-chess-pgn; charset=utf-8',
      'Content-Disposition': `attachment; filename="off-book_${record.id}.pgn"`,
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
    });
    response.end(request.method === 'HEAD' ? undefined : text);
    return;
  }
  const isApi = path === '/api' || path.startsWith('/api/') || path.startsWith('/play/');
  if (!isApi && client !== undefined && (await client.serve(request, response, path))) return;
  return json(response, 404, { error: 'Not found' });
}

// A text frame as a string. `ws` hands over a Buffer by default, but its type also allows fragments.
function textOf(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8');
}

function pathOf(request: IncomingMessage): string {
  return new URL(request.url ?? '/', 'http://localhost').pathname;
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
