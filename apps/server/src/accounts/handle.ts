// Handles (P2-02): chosen by the player at first sign-in, under lila's username rules, and unique ignoring
// case. The database enforces the same shape (20261216120000_accounts_and_challenges.sql).

export const HANDLE = /^[A-Za-z][A-Za-z0-9_-]{0,18}[A-Za-z0-9]$/;

// Names that would pass for the site or its staff, as lila keeps its own list of reserved names.
const RESERVED = new Set([
  'admin',
  'administrator',
  'anonymous',
  'guest',
  'lichess',
  'mod',
  'moderator',
  'offbook',
  'off-book',
  'off_book',
  'root',
  'staff',
  'support',
  'system',
]);

export type HandleCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'length' | 'characters' | 'start' | 'end' | 'reserved' };

export function checkHandle(handle: string): HandleCheck {
  if (handle.length < 2 || handle.length > 20) return { ok: false, reason: 'length' };
  if (!/^[A-Za-z0-9_-]+$/.test(handle)) return { ok: false, reason: 'characters' };
  if (!/^[A-Za-z]/.test(handle)) return { ok: false, reason: 'start' };
  if (!/[A-Za-z0-9]$/.test(handle)) return { ok: false, reason: 'end' };
  if (RESERVED.has(handle.toLowerCase())) return { ok: false, reason: 'reserved' };
  return { ok: true };
}
