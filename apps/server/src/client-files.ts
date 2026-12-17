// Serves the client's built bundle (P2-14) from the same process and origin as the API and the game
// WebSocket, so sessions need no cross-origin handling once deployed (P2-01).
//
// Vite names everything under /assets/ by its content hash, so those files are cached for a year, as are
// the analysis board's engine files under /engine/, named by version or by hash (P2-19); everything else,
// index.html and the manifest included, is revalidated on every load. An address with
// no extension that matches no file is one of the client's own pages, such as a game at /abcd1234, and
// gets index.html.
//
// Every file is sent cross-origin isolated, as Lichess's pages are, because the engine's threads need
// `SharedArrayBuffer` (P2-19): the page and the engine's workers alike carry the opener and embedder
// policies, and nothing is offered to other origins. Files are streamed, since a network is 98.5 MB.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

/** Sent with every file: the isolation the engine's threads need, and no embedding by other origins. */
export const ISOLATION_HEADERS: Readonly<Record<string, string>> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const CACHED_FOR_GOOD = ['assets/', 'engine/'];

const IMMUTABLE = 'public, max-age=31536000, immutable';

export interface ClientFiles {
  /** Answers the request from the bundle, or returns false if the bundle has nothing for it. */
  serve(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<boolean>;
}

export function clientFiles(directory: string): ClientFiles {
  const root = path.resolve(directory);

  async function fileAt(pathname: string): Promise<{ file: string; size: number } | undefined> {
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return undefined;
    }
    if (decoded.includes('\0')) return undefined;
    const candidate = path.resolve(root, `.${decoded}`);
    // Nothing outside the bundle, however the address is spelt.
    if (candidate !== root && !candidate.startsWith(root + path.sep)) return undefined;
    const info = await stat(candidate).catch(() => undefined);
    return info?.isFile() === true ? { file: candidate, size: info.size } : undefined;
  }

  return {
    async serve(request, response, pathname) {
      let found = await fileAt(pathname);
      if (found === undefined) {
        if (path.extname(pathname) !== '') return false;
        found = await fileAt('/index.html');
        if (found === undefined) return false;
      }
      const { file, size } = found;
      const relative = path.relative(root, file).split(path.sep).join('/');
      response.writeHead(200, {
        'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'Content-Length': size,
        'Cache-Control': CACHED_FOR_GOOD.some(prefix => relative.startsWith(prefix)) ? IMMUTABLE : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        ...ISOLATION_HEADERS,
      });
      if (request.method === 'HEAD') {
        response.end();
        return true;
      }
      await new Promise<void>(resolve => {
        const stream = createReadStream(file);
        stream.on('error', () => {
          response.destroy();
          resolve();
        });
        stream.on('end', resolve);
        stream.pipe(response);
      });
      return true;
    },
  };
}
