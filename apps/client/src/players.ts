// Players' handles, looked up by id: games name their players by Off Book's own ids (D-09).

import { useEffect, useState } from 'react';

import type { PlayerView } from '@off-book/protocol';

import { getJson } from './api.ts';

export function usePlayers(ids: readonly string[]): Readonly<Record<string, string>> {
  const [names, setNames] = useState<Record<string, string>>({});
  const key = ids.join(' ');
  useEffect(() => {
    if (key === '') return () => {};
    let current = true;
    void Promise.all(
      key.split(' ').map(async id => {
        const answer = await getJson<PlayerView>(`/api/users/${encodeURIComponent(id)}`);
        return [id, answer.body?.handle ?? id] as const;
      }),
    ).then(entries => {
      if (current) setNames(Object.fromEntries(entries));
    });
    return () => {
      current = false;
    };
  }, [key]);
  return names;
}
