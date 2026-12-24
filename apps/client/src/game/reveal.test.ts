import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { RevealView } from '@off-book/protocol';

import { abortChoice, evalText, secondsLeft, sideText } from './reveal.ts';

const view = (overrides: Partial<RevealView> = {}): RevealView => ({
  gameId: 'abcd1234',
  firstMove: null,
  redrawAvailable: false,
  abortsLeft: 3,
  ...overrides,
});

test('the player is told their colour and side', () => {
  assert.equal(sideText('white', 'balanced'), 'You are White, in a level position');
  assert.equal(sideText('black', 'worse'), 'You are Black, with the worse side');
});

test('the eval is in pawns, signed, and the countdown in whole seconds that stop at none', () => {
  assert.equal(evalText(123), '+1.23');
  assert.equal(evalText(-90), '-0.90');
  assert.equal(secondsLeft(30_000, 0), 30);
  assert.equal(secondsLeft(30_000, 29_001), 1);
  assert.equal(secondsLeft(30_000, 31_000), 0);
});

test('an unused redraw comes first, then the aborts left, then nothing', () => {
  assert.equal(abortChoice(view({ redrawAvailable: true, abortsLeft: 0 })).label, 'Redraw position');
  assert.equal(abortChoice(view({ redrawAvailable: true, abortsLeft: 0 })).disabled, false);
  assert.match(abortChoice(view({ abortsLeft: 1 })).note, /^1 abort left/);
  assert.equal(abortChoice(view({ abortsLeft: 0 })).disabled, true);
});
