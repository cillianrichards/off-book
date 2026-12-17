// The clocks a player sees (P2-16), counted down locally between the server's messages and reset to the
// server's figures by every one of them, as lila's round clock does. The server alone decides when time
// runs out (P2-07); these only show it.
//
// Pure: the page passes in the time.

import type { ClockReading } from '@off-book/protocol';
import type { Colour } from '@off-book/rules';

/** When the page last heard the clocks from the server, and when the player's own move stopped theirs. */
export interface ClockAnchor {
  /** `performance.now()` when the reading arrived. */
  readonly receivedAt: number;
  /** When the player moved and is waiting for the server to confirm it: their clock stops then. */
  readonly frozenAt?: number;
}

/** Each side's time left, in milliseconds, at `now`. Only `running` counts down. */
export function remainingMs(
  reading: ClockReading,
  running: Colour | undefined,
  anchor: ClockAnchor,
  colour: Colour,
  now: number,
): number {
  const base = reading[colour] * 10;
  if (running !== colour) return base;
  const until = anchor.frozenAt === undefined ? now : Math.min(now, anchor.frozenAt);
  return Math.max(0, base - Math.max(0, until - anchor.receivedAt));
}

/** Whose clock is running: the side to move, once the server says the clocks have started. */
export function runningSide(reading: ClockReading, turn: Colour, playing: boolean): Colour | undefined {
  return playing && reading.running ? turn : undefined;
}

/**
 * As lila writes a clock: minutes and seconds, both two digits; tenths below ten seconds; hours in front
 * from an hour up. Rounded down, so a clock never shows time the player does not have.
 */
export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.floor(clamped / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const base = `${pad(minutes)}:${pad(seconds)}`;
  if (hours > 0) return `${hours}:${base}`;
  if (clamped < 10_000) return `${base}.${Math.floor((clamped % 1000) / 100)}`;
  return base;
}

/** lila's low-time threshold: an eighth of the starting time, but at least 10 seconds and at most a minute. */
export function isLow(ms: number, initialSeconds: number): boolean {
  return ms < 1000 * Math.min(60, Math.max(10, initialSeconds * 0.125));
}

const pad = (value: number): string => String(value).padStart(2, '0');
