// A pairing store in memory, for tests; it keeps the same contract as PostgreSQL's.

import type { Pairing, PairingStore } from '../pairing/index.ts';

const refuseRepeats = ({ draws }: Pairing) => {
  if (new Set(draws.map(draw => draw.positionId)).size !== draws.length)
    throw new Error('A position is drawn at most once in a pairing.');
};

export class MemoryPairingStore implements PairingStore {
  readonly #pairings = new Map<string, Pairing>();

  async insert(pairing: Pairing): Promise<'inserted' | 'duplicateId'> {
    refuseRepeats(pairing);
    if (this.#pairings.has(pairing.id)) return 'duplicateId';
    this.#pairings.set(pairing.id, structuredClone(pairing));
    return 'inserted';
  }

  async update(pairing: Pairing): Promise<void> {
    refuseRepeats(pairing);
    this.#pairings.set(pairing.id, structuredClone(pairing));
  }

  async load(id: string): Promise<Pairing | undefined> {
    return structuredClone(this.#pairings.get(id));
  }

  async recentPositions(userId: string, limit: number): Promise<string[]> {
    return [...this.#pairings.values()]
      .filter(pairing => pairing.players.some(player => player.userId === userId))
      .toSorted((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
      .flatMap(pairing => pairing.draws.map(draw => draw.positionId).toReversed())
      .slice(0, limit);
  }

  async loadLive(): Promise<Pairing[]> {
    return structuredClone(
      [...this.#pairings.values()]
        .filter(pairing => pairing.state !== 'finished' && pairing.state !== 'aborted')
        .sort((a, b) => a.createdAt - b.createdAt),
    );
  }
}
