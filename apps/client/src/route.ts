// Which page an address shows. Game pages sit at the game's id, as lila's do (`/abcd1234`), and so does a
// challenge, whose game takes its id; the id's format matches the server's (`apps/server/src/game/ids.ts`).
// A finished game's analysis board is at `/abcd1234/analysis`.

export type Route =
  | { readonly page: 'home' }
  | { readonly page: 'signUp' }
  | { readonly page: 'privacy' }
  /** A player's game preferences (P2-23, P2-25). */
  | { readonly page: 'preferences' }
  | { readonly page: 'game'; readonly id: string }
  /** A finished game on the analysis board (P2-19). */
  | { readonly page: 'analysis'; readonly id: string }
  | { readonly page: 'notFound' };

const GAME_ID = /^[0-9A-Za-z]{8}$/;

export function routeOf(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '');
  if (path === '') return { page: 'home' };
  if (path === '/sign-up') return { page: 'signUp' };
  if (path === '/privacy') return { page: 'privacy' };
  if (path === '/preferences') return { page: 'preferences' };
  const [segment = '', rest, ...more] = path.slice(1).split('/');
  if (!GAME_ID.test(segment) || more.length > 0) return { page: 'notFound' };
  if (rest === undefined) return { page: 'game', id: segment };
  if (rest === 'analysis') return { page: 'analysis', id: segment };
  return { page: 'notFound' };
}
