// One player's clock (P2-16): ticks while it runs, highlighted when running, red when low, as lila shows
// them. The time comes from clock.ts; this only redraws it.

import { useEffect, useState } from 'react';

import type { ClockReading } from '@off-book/protocol';
import type { Colour } from '@off-book/rules';

import { type ClockAnchor, formatClock, isLow, remainingMs } from './clock.ts';

export interface ClockProps {
  readonly colour: Colour;
  readonly reading: ClockReading;
  readonly running: Colour | undefined;
  readonly anchor: ClockAnchor;
  readonly initialSeconds: number;
}

// Often enough for tenths under ten seconds; the time itself is always worked out afresh.
const TICK_MS = 100;

export function Clock({ colour, reading, running, anchor, initialSeconds }: ClockProps) {
  const ticking = running === colour && anchor.frozenAt === undefined;
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    setNow(performance.now());
    if (!ticking) return () => {};
    const timer = setInterval(() => setNow(performance.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [ticking, anchor, reading]);

  const ms = remainingMs(reading, running, anchor, colour, now);
  const classes = ['clock', running === colour ? 'running' : '', isLow(ms, initialSeconds) ? 'low' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <time className={classes} aria-label={`${colour}'s clock`} role="timer">
      {formatClock(ms)}
    </time>
  );
}
