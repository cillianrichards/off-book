import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TIME_CONTROL_PRESETS } from '@off-book/protocol';

import { acceptorBand, bandDescription, clockLabel, handleProblem, signInProblem } from './labels.ts';

test('writes time controls as Lichess does', () => {
  assert.deepEqual(TIME_CONTROL_PRESETS.map(clockLabel), [
    '1+0',
    '2+1',
    '3+0',
    '3+2',
    '5+0',
    '5+3',
    '10+0',
    '10+5',
    '15+10',
    '30+0',
    '30+20',
  ]);
  assert.equal(clockLabel({ initialSeconds: 30, incrementSeconds: 0 }), '½+0');
});

test('whoever accepts takes the matching band and side', () => {
  assert.equal(acceptorBand('better'), 'worse');
  assert.equal(acceptorBand('worse'), 'better');
  assert.equal(acceptorBand('balanced'), 'balanced');
  assert.match(bandDescription('balanced'), /level position/);
  assert.match(bandDescription('worse'), /worse side/);
});

test('explains a failed sign-in and a refused handle', () => {
  assert.equal(signInProblem(null), undefined);
  assert.match(signInProblem('cancelled') ?? '', /cancelled/);
  assert.match(signInProblem('lichess') ?? '', /try again/);
  assert.match(handleProblem('taken'), /already/);
  assert.match(handleProblem('start'), /letter/);
});
