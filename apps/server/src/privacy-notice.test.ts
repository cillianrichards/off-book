// The privacy notice (X-05, apps/client/src/PrivacyPage.tsx) must stay true to what the server does: every
// cookie it sets is named there with how long it lasts, and the running records are kept as long as it says.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { COOKIES } from './accounts/index.ts';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const notice = read('../../client/src/PrivacyPage.tsx').replace(/\s+/g, ' ');

const lifetime = (seconds: number): string => {
  if (seconds === 365 * 24 * 60 * 60) return 'a year';
  if (seconds % 60 === 0 && seconds < 60 * 60) return `${seconds / 60} minutes`;
  throw new Error(`Say in the notice how long ${seconds} seconds is, then teach this test the wording.`);
};

test('names every cookie the server sets, with how long it lasts', () => {
  for (const { name, seconds } of COOKIES) {
    const at = notice.indexOf(`<code>${name}</code>`);
    assert.ok(at >= 0, `${name} is not in the privacy notice`);
    const entry = notice.slice(at, notice.indexOf('</li>', at));
    assert.ok(
      entry.includes(lifetime(seconds)),
      `the notice should say ${name} lasts up to ${lifetime(seconds)}`,
    );
  }
});

test('keeps the running records as long as the notice says', () => {
  const days = /retentionInDays: (\d+)/.exec(read('../../../infra/main.bicep'))?.[1];
  assert.ok(days !== undefined);
  assert.ok(notice.includes(`These records are kept for ${days} days`), `the notice should say ${days} days`);
});
