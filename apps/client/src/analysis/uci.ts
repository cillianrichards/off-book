// Reading Stockfish's UCI output for the analysis board (P2-19), as lila's ceval protocol reads it: each
// `info` line gives a depth and, for each of the MultiPV lines, a score and a principal variation. Scores
// arrive from the side to move's point of view; here they are always White's, as lila shows them.
//
// Pure: lines in, evals out. The engine wrapper feeds it.

export interface Line {
  /** Centipawns for White, unless the line is a mate. */
  readonly cp?: number;
  /** Moves to mate: positive if White mates, negative if Black does. */
  readonly mate?: number;
  /** The line's moves in UCI, from the searched position. */
  readonly moves: readonly string[];
  readonly depth: number;
}

export interface Eval {
  readonly fen: string;
  readonly depth: number;
  readonly nodes: number;
  /** Best first; the first line's score is the position's eval. */
  readonly lines: readonly Line[];
  /** Set once the search is over. */
  readonly bestmove?: string;
}

export interface Info {
  readonly depth: number;
  readonly multipv: number;
  readonly nodes: number;
  /** From the side to move's point of view, as UCI gives it. */
  readonly score: { readonly kind: 'cp' | 'mate'; readonly value: number; readonly bound: boolean };
  readonly moves: readonly string[];
}

/** An `info` line with a score and a variation, or undefined for any other line. */
export function parseInfo(text: string): Info | undefined {
  const parts = text.trim().split(/\s+/);
  if (parts[0] !== 'info') return undefined;
  let depth: number | undefined;
  let multipv = 1;
  let nodes: number | undefined;
  let score: Info['score'] | undefined;
  let moves: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    const word = parts[i];
    if (word === 'depth') depth = Number(parts[++i]);
    else if (word === 'multipv') multipv = Number(parts[++i]);
    else if (word === 'nodes') nodes = Number(parts[++i]);
    else if (word === 'score') {
      const kind = parts[++i];
      const value = Number(parts[++i]);
      const next = parts[i + 1];
      const bound = next === 'lowerbound' || next === 'upperbound';
      if (bound) i++;
      if (kind === 'cp' || kind === 'mate') score = { kind, value, bound };
    } else if (word === 'pv') {
      moves = parts.slice(i + 1);
      break;
    }
  }
  if (depth === undefined || nodes === undefined || score === undefined || moves.length === 0)
    return undefined;
  if (![depth, multipv, nodes, score.value].every(Number.isFinite)) return undefined;
  return { depth, multipv, nodes, score, moves };
}

/** The search of one position, built up line by line. */
export interface Search {
  readonly fen: string;
  readonly whiteToMove: boolean;
  /** The most lines a depth has given so far: fewer than asked for when there are fewer legal moves. */
  readonly expected: number;
  readonly current?: Eval;
}

export function startSearch(fen: string): Search {
  return { fen, whiteToMove: fen.split(' ')[1] !== 'b', expected: 1 };
}

/**
 * The search after one line of the engine's output, and whether it now has an eval worth showing: once
 * every line of a depth has arrived, or when the search ends. As in lila, a bound on the best line is
 * skipped, depths are taken in order, and a "mate in 0" is ignored.
 */
export function readLine(search: Search, text: string): { search: Search; changed: boolean } {
  const parts = text.trim().split(/\s+/);
  if (parts[0] === 'bestmove') {
    const current: Eval = search.current ?? { fen: search.fen, depth: 0, nodes: 0, lines: [] };
    const bestmove = parts[1];
    return {
      search: { ...search, current: bestmove === undefined ? current : { ...current, bestmove } },
      changed: true,
    };
  }
  const info = parseInfo(text);
  if (info === undefined) return { search, changed: false };
  const { score } = info;
  if (score.kind === 'mate' && score.value === 0) return { search, changed: false };
  if (score.bound && info.multipv === 1) return { search, changed: false };
  const sign = search.whiteToMove ? 1 : -1;
  const line: Line =
    score.kind === 'mate'
      ? { mate: sign * score.value, moves: info.moves, depth: info.depth }
      : { cp: sign * score.value, moves: info.moves, depth: info.depth };

  let current = search.current;
  if (info.multipv === 1) {
    // A new depth starts a new eval; a repeat of an earlier depth is ignored.
    if (current !== undefined && info.depth <= current.depth) return { search, changed: false };
    current = { fen: search.fen, depth: info.depth, nodes: info.nodes, lines: [line] };
  } else {
    if (current === undefined) return { search, changed: false };
    const lines = [...current.lines];
    lines[info.multipv - 1] = line;
    current = { ...current, lines, nodes: Math.max(current.nodes, info.nodes) };
  }
  const expected = Math.max(search.expected, info.multipv);
  return { search: { ...search, expected, current }, changed: info.multipv === expected };
}

/**
 * White's winning chances, from -1 to 1, from centipawns or a mate, by lila's formula (`WinPercent`):
 * the curve Lichess fitted to its players' results.
 */
export function winningChances(line: Pick<Line, 'cp' | 'mate'>): number {
  if (line.mate !== undefined) return line.mate > 0 ? 1 : -1;
  const cp = Math.max(-1000, Math.min(1000, line.cp ?? 0));
  return 2 / (1 + Math.exp(-0.00368208 * cp)) - 1;
}

/** How an eval is written, as lila's ceval writes it: +0.3, -1.2, #3, #-2. */
export function formatEval(line: Pick<Line, 'cp' | 'mate'>): string {
  if (line.mate !== undefined) return `#${line.mate}`;
  const pawns = (line.cp ?? 0) / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}
