// The development seed (P2-20): test users to sign in as. Only ever for a local stack: `pnpm db:seed` refuses
// any other database. The seed also loads pool v1, through P3-04's loader, which games are drawn from (P3-12).

/** The test users the seed makes, by handle, as the development sign-in finds them. */
export const TEST_HANDLES = ['Alice', 'Bob', 'Carol', 'Dave'] as const;

/** Whether a database address is a local stack's, the only kind the seed will write to. */
export function isLocalDatabase(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}
