import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatClock, isLow, remainingMs, runningSide } from './clock.ts';

// Ten minutes each, in the server's centiseconds.
const reading = { white: 60_000, black: 59_000, running: true };

test('writes clocks as lila does', () => {
  assert.equal(formatClock(600_000), '10:00');
  assert.equal(formatClock(180_000), '03:00');
  assert.equal(formatClock(59_999), '00:59', 'rounded down: never time the player lacks');
  assert.equal(formatClock(10_000), '00:10');
  assert.equal(formatClock(9_999), '00:09.9', 'tenths below ten seconds');
  assert.equal(formatClock(450), '00:00.4');
  assert.equal(formatClock(0), '00:00.0');
  assert.equal(formatClock(-5), '00:00.0');
  assert.equal(formatClock(3_600_000), '1:00:00');
  assert.equal(formatClock(5_430_000), '1:30:30');
});

test('only the side to move counts down, from when the server last spoke', () => {
  const anchor = { receivedAt: 1000 };
  assert.equal(remainingMs(reading, 'white', anchor, 'white', 1000), 600_000);
  assert.equal(remainingMs(reading, 'white', anchor, 'white', 4250), 596_750);
  assert.equal(remainingMs(reading, 'white', anchor, 'black', 4250), 590_000, 'Black waits');
  assert.equal(remainingMs(reading, 'white', anchor, 'white', 1_000_000), 0, 'never below zero');
});

test('nothing counts down before the clocks start, or after the game', () => {
  assert.equal(runningSide({ ...reading, running: false }, 'white', true), undefined);
  assert.equal(runningSide(reading, 'black', false), undefined);
  assert.equal(runningSide(reading, 'black', true), 'black');
  assert.equal(remainingMs(reading, undefined, { receivedAt: 0 }, 'white', 99_000), 600_000);
});

test('the player’s clock stops when they move, before the server confirms it', () => {
  const anchor = { receivedAt: 1000, frozenAt: 3000 };
  assert.equal(remainingMs(reading, 'white', anchor, 'white', 9000), 598_000);
});

test('runs low as lila judges it: an eighth of the start, between 10 seconds and a minute', () => {
  assert.equal(isLow(59_000, 600), true, '10+0: under a minute');
  assert.equal(isLow(61_000, 600), false);
  assert.equal(isLow(22_000, 180), true, '3+0: under 22.5 seconds');
  assert.equal(isLow(23_000, 180), false);
  assert.equal(isLow(9_000, 60), true, '1+0: under 10 seconds');
  assert.equal(isLow(11_000, 60), false);
});
