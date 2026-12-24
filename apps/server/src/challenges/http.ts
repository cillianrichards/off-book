// The challenge links' addresses (P2-13):
//   POST /api/challenges {clock, band}         make a link; signed in only
//   GET  /api/challenges/:id                     the challenge, as anyone with the link sees it
//   POST /api/challenges/:id/accept              play it; signed in only
//   POST /api/challenges/:id/arrive              say you are on its page; its players only
//   POST /api/challenges/:id/cancel              withdraw it before its game starts; its players only

import { fromOwnPages, json, readJson, type Routes } from '../http.ts';
import type { Authenticate } from '../server.ts';
import type { Challenges, NewChallenge } from './service.ts';

export function challengeRoutes(
  challenges: Challenges,
  authenticate: Authenticate,
  publicUrl: string,
): Routes {
  return async (request, response, url) => {
    const path = url.pathname;
    const method = request.method ?? 'GET';
    if (path !== '/api/challenges' && !path.startsWith('/api/challenges/')) return false;

    if (path === '/api/challenges' && method === 'POST') {
      if (!fromOwnPages(request, publicUrl)) return refuse(response, 403, 'Not from this site');
      const userId = await authenticate(request);
      if (userId === undefined) return refuse(response, 401, 'Sign in to make a challenge');
      const body = (await readJson(request)) as Partial<NewChallenge> | undefined;
      const clock = body?.clock;
      const made = await challenges.create(userId, {
        clock: {
          initialSeconds: Number(clock?.initialSeconds),
          incrementSeconds: Number(clock?.incrementSeconds),
        },
        band: body?.band ?? 'balanced',
      });
      if (made.ok) json(response, 201, { id: made.id });
      else json(response, 400, { error: made.error, message: made.message });
      return true;
    }

    const [, , , id = '', action] = path.split('/');
    if (!/^[0-9A-Za-z]{8}$/.test(id)) return refuse(response, 404, 'No such challenge');

    if (action === undefined && (method === 'GET' || method === 'HEAD')) {
      const view = await challenges.view(id);
      if (view === undefined) return refuse(response, 404, 'No such challenge');
      json(response, 200, view);
      return true;
    }

    if ((action === 'accept' || action === 'arrive' || action === 'cancel') && method === 'POST') {
      if (!fromOwnPages(request, publicUrl)) return refuse(response, 403, 'Not from this site');
      const userId = await authenticate(request);
      if (userId === undefined) return refuse(response, 401, 'Sign in to play');
      if (action === 'cancel') {
        const cancelled = await challenges.cancel(id, userId);
        json(response, cancelled ? 200 : 409, cancelled ? {} : { error: 'Not an open challenge of yours' });
        return true;
      }
      if (action === 'arrive') {
        const view = await challenges.arrive(id, userId);
        if (view === undefined) return refuse(response, 404, 'No such challenge');
        json(response, 200, view);
        return true;
      }
      const accepted = await challenges.accept(id, userId);
      if (accepted.ok) json(response, 200, accepted.challenge);
      else if (accepted.error === 'notFound') json(response, 404, { error: accepted.error });
      else json(response, 409, { error: accepted.error });
      return true;
    }

    return refuse(response, 405, 'Method not allowed');
  };
}

function refuse(response: Parameters<Routes>[1], status: number, error: string): true {
  json(response, status, { error });
  return true;
}
