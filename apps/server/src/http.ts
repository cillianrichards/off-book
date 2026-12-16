// Small HTTP helpers shared by the server and its modules' routes: JSON in and out, cookies, and the check
// that a request which changes something came from Off Book's own pages.

import type { IncomingMessage, ServerResponse } from 'node:http';

/** A module's HTTP routes: answers the request and returns true, or returns false to leave it to others. */
export type Routes = (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean>;

export function json(
  response: ServerResponse,
  status: number,
  body: unknown,
  cookies: readonly string[] = [],
): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    ...(cookies.length === 0 ? {} : { 'Set-Cookie': [...cookies] }),
  });
  response.end(response.req.method === 'HEAD' ? undefined : text);
}

export function redirect(response: ServerResponse, location: string, cookies: readonly string[] = []): void {
  response.writeHead(302, {
    Location: location,
    'Cache-Control': 'no-store',
    ...(cookies.length === 0 ? {} : { 'Set-Cookie': [...cookies] }),
  });
  response.end();
}

const MAX_BODY = 16 * 1024;

/** A JSON request body, or undefined if it is missing, too large or not JSON. */
export async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

export function cookie(request: IncomingMessage, name: string): string | undefined {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

/** A cookie only the server reads, sent only to this site; `Secure` whenever the site is on HTTPS. */
export function setCookie(name: string, value: string, maxAgeSeconds: number, secure: boolean): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export const clearCookie = (name: string, secure: boolean): string => setCookie(name, '', 0, secure);

/**
 * Whether a request that changes something came from Off Book's own pages: JSON, as only a script can send,
 * and from this site when the browser says where it came from. With SameSite cookies this stops other sites
 * acting for a signed-in player.
 */
export function fromOwnPages(request: IncomingMessage, publicUrl: string): boolean {
  if (!(request.headers['content-type'] ?? '').startsWith('application/json')) return false;
  const origin = request.headers.origin;
  return origin === undefined || origin === new URL(publicUrl).origin;
}
