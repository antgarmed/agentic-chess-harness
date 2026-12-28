import { Chess, type Color as Side, type Square, SQUARES } from "chess.js";
import { createGame } from "./game.ts";
import type { Color, Outcome } from "./types.ts";

/** A piece that attacks a square: its letter and square, such as `Bc4`, with `P` for a pawn. */
export interface Attacker {
  readonly piece: string;
  /** Moving it off its line would leave its king attacked. */
  readonly pinned?: true;
}

/** What stands on a square and what attacks it. */
export interface SquareAttackers {
  /** Color and letter of the piece on the square. Absent when it is empty. */
  readonly occupant?: { readonly color: Color; readonly piece: string };
  /** The pieces of each color that attack the square, those of its own color defending it. */
  readonly attackedBy: Readonly<Record<Color, readonly Attacker[]>>;
}

/** The position that a line of moves leads to. */
export interface Simulation {
  /** After the moves that could be played. */
  readonly fen: string;
  /** Whether the side to move is in check. */
  readonly check: boolean;
  /**
   * The line ends the game. A repetition is only counted within the line, since a position does not
   * carry the moves before it.
   */
  readonly outcome?: Outcome;
  /** The first move that could not be played, and its index in the line. */
  readonly stopped?: { readonly move: string; readonly index: number };
}

/** Whether `square` names a square of the board, such as `e4`. */
export function isSquare(square: string): boolean {
  return (SQUARES as readonly string[]).includes(square);
}

/** Whether taking the piece off `from` would uncover an attack on its king. */
function isPinned(fen: string, from: Square): boolean {
  const chess = new Chess(fen);
  const piece = chess.get(from);
  if (!piece || piece.type === "k") return false;
  const [king] = chess.findPiece({ type: "k", color: piece.color });
  if (!king) return false;
  const enemy: Side = piece.color === "w" ? "b" : "w";
  const before = new Set(chess.attackers(king, enemy));
  chess.remove(from);
  return chess.attackers(king, enemy).some((attacker) => !before.has(attacker));
}

/**
 * The pieces that attack `square`. Attacks are geometric: a pinned piece is listed, and marked,
 * though it may not be able to capture.
 *
 * @throws {@link Error} If `fen` or `square` is not valid.
 */
export function attackers(fen: string, square: string): SquareAttackers {
  if (!isSquare(square)) throw new Error(`Not a square: ${square}`);
  const chess = new Chess(fen);
  const target = square as Square;
  const by = (side: Side): Attacker[] =>
    chess
      .attackers(target, side)
      .sort()
      .map((from) => ({
        piece: `${chess.get(from)?.type.toUpperCase() ?? ""}${from}`,
        ...(isPinned(fen, from) && { pinned: true as const }),
      }));
  const occupant = chess.get(target);
  return {
    ...(occupant && {
      occupant: {
        color: occupant.color === "w" ? ("white" as const) : ("black" as const),
        piece: occupant.type.toUpperCase(),
      },
    }),
    attackedBy: { white: by("w"), black: by("b") },
  };
}

/**
 * Plays a line of moves of both sides from `fen`, on a copy. Moves are read as the referee reads
 * them, and the line stops at the first one that cannot be played.
 *
 * @throws {@link Error} If `fen` is not a valid position.
 */
export function simulate(fen: string, moves: readonly string[]): Simulation {
  const game = createGame({ fen });
  let stopped: Simulation["stopped"];
  for (const [index, move] of moves.entries()) {
    if (game.submitMove(move).status === "accepted") continue;
    stopped = { move, index };
    break;
  }
  const { fen: reached, outcome } = game.snapshot();
  return {
    fen: reached,
    check: new Chess(reached).inCheck(),
    ...(outcome && { outcome }),
    ...(stopped && { stopped }),
  };
}
