// Accounts (P2-02): signing in with Lichess, Off Book's own users and sessions, and chosen handles. Only this
// module knows about Lichess accounts (D-09).

export { accountRoutes, COOKIES, devSignInAllowed, SESSION_COOKIE, sessionAuthenticate } from './http.ts';
export type { AccountRoutesOptions } from './http.ts';
export { checkHandle, HANDLE } from './handle.ts';
export type { HandleCheck } from './handle.ts';
export { HttpLichessApi } from './lichess.ts';
export type { LichessAccount, LichessApi } from './lichess.ts';
export { PostgresAccountStore } from './postgres-store.ts';
export { newUserId, safeReturn, SESSION_MS, SIGN_UP_MS, SignIn } from './sign-in.ts';
export type { Callback, Completed, SignInOptions } from './sign-in.ts';
export type { AccountStore, Created, NewUser, Provider, SignUp, User } from './store.ts';
