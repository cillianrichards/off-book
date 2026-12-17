// The analysis board's moves (P2-19): the game as played, with the player's own moves branching off it as
// side lines, as in lila's analysis tree. A node's first child continues its line; any others are side
// lines. A node is found by its path, the child chosen at each step from the start.
//
// Pure and immutable: adding a move returns a new tree.

import { ChessGame, type Promotion, type Square } from '@off-book/rules';

export interface Node {
  /** Moves from the starting position: 0 at the start. */
  readonly ply: number;
  readonly san?: string;
  readonly uci?: string;
  readonly fen: string;
  readonly check: boolean;
  /** Whether the move is part of the game as played. */
  readonly mainline: boolean;
  readonly children: readonly Node[];
}

export type Path = readonly number[];

export function treeFromGame(initialFen: string, sans: readonly string[]): Node {
  const game = ChessGame.replay(initialFen, []);
  const nodes: Omit<Node, 'children'>[] = [{ ply: 0, fen: initialFen, check: game.isCheck, mainline: true }];
  sans.forEach((san, index) => {
    const replayed = ChessGame.replay(initialFen, sans.slice(0, index + 1));
    nodes.push({
      ply: index + 1,
      san,
      uci: replayed.uciMoves.at(-1),
      fen: replayed.fen,
      check: replayed.isCheck,
      mainline: true,
    });
  });
  let tree: Node | undefined;
  for (let index = nodes.length - 1; index >= 0; index--) {
    tree = { ...(nodes[index] as Omit<Node, 'children'>), children: tree === undefined ? [] : [tree] };
  }
  return tree as Node;
}

/** The nodes from the start to the one at the path, both included. */
export function nodesTo(root: Node, path: Path): Node[] {
  const nodes = [root];
  let node = root;
  for (const index of path) {
    const child = node.children[index];
    if (child === undefined) break;
    nodes.push(child);
    node = child;
  }
  return nodes;
}

export function nodeAt(root: Node, path: Path): Node {
  return nodesTo(root, path).at(-1) as Node;
}

/** A path cut to the nodes that exist. */
export function validPath(root: Node, path: Path): Path {
  return path.slice(0, nodesTo(root, path).length - 1);
}

/** The moves in UCI from the start to the node at the path, for the engine. */
export function ucisTo(root: Node, path: Path): string[] {
  return nodesTo(root, path)
    .slice(1)
    .map(node => node.uci as string);
}

/**
 * Plays a move from the node at the path. A move already there is followed rather than added again; a
 * new one becomes a side line, or continues the line if the node had no move after it.
 */
export function addMove(
  root: Node,
  path: Path,
  from: Square,
  to: Square,
  promotion?: Promotion,
): { root: Node; path: Path } | undefined {
  const line = nodesTo(root, path);
  const sans = line.slice(1).map(node => node.san as string);
  const game = ChessGame.replay(root.fen, sans);
  const played = game.play({ from, to, ...(promotion === undefined ? {} : { promotion }) });
  if (!played.ok) return undefined;
  const parent = line.at(-1) as Node;
  const existing = parent.children.findIndex(child => child.uci === played.uci);
  if (existing !== -1) return { root, path: [...path, existing] };
  const node: Node = {
    ply: parent.ply + 1,
    san: played.san,
    uci: played.uci,
    fen: game.fen,
    check: game.isCheck,
    mainline: false,
    children: [],
  };
  return {
    root: updateAt(root, path, at => ({ ...at, children: [...at.children, node] })),
    path: [...path, parent.children.length],
  };
}

/** Whether a move from the node at the path needs a promotion piece chosen. */
export function needsPromotion(root: Node, path: Path, from: Square, to: Square): boolean {
  const game = ChessGame.replay(
    root.fen,
    nodesTo(root, path)
      .slice(1)
      .map(node => node.san as string),
  );
  return !game.isLegal({ from, to }) && game.isLegal({ from, to, promotion: 'q' });
}

/** Legal moves from the node at the path, for the board. */
export function destsAt(root: Node, path: Path): Map<Square, Square[]> {
  const game = ChessGame.replay(
    root.fen,
    nodesTo(root, path)
      .slice(1)
      .map(node => node.san as string),
  );
  return game.outcome === undefined ? game.legalMoves() : new Map();
}

export type Step = 'first' | 'prev' | 'next' | 'last';

/** Moving along the line the node is on: back towards the start, or on along first children. */
export function step(root: Node, path: Path, which: Step): Path {
  if (which === 'first') return [];
  if (which === 'prev') return path.slice(0, -1);
  const next = [...path];
  let node = nodeAt(root, path);
  do {
    if (node.children.length === 0) break;
    next.push(0);
    node = node.children[0] as Node;
  } while (which === 'last');
  return next;
}

/** The game's own moves, start to finish. */
export function mainline(root: Node): Node[] {
  const nodes = [root];
  let node = root;
  while (node.children[0]?.mainline === true) {
    node = node.children[0];
    nodes.push(node);
  }
  return nodes;
}

/** The path to the mainline's node at a ply. */
export function mainlinePath(ply: number): Path {
  return Array.from({ length: Math.max(0, ply) }, () => 0);
}

function updateAt(node: Node, path: Path, change: (node: Node) => Node): Node {
  if (path.length === 0) return change(node);
  const [index, ...rest] = path as [number, ...number[]];
  const children = node.children.map((child, at) => (at === index ? updateAt(child, rest, change) : child));
  return { ...node, children };
}
