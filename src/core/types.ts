/** A side of the board. */
export type Color = "white" | "black";

/** Draw rules the referee applies by itself, without a claim from a player. */
export type DrawReason =
  "stalemate" | "insufficient_material" | "threefold_repetition" | "fifty_moves";

/**
 * How a finished game ended. `illegal_attempts` is a forfeit: the loser used up its attempts.
 * `move_limit` is a game cut off without a result, which is not a draw.
 */
export type Outcome =
  | { kind: "checkmate"; winner: Color }
  | { kind: "draw"; reason: DrawReason }
  | { kind: "resignation"; winner: Color }
  | { kind: "illegal_attempts"; winner: Color }
  | { kind: "move_limit" };

/** An accepted move in canonical notation, however it was typed. */
export interface PlayedMove {
  /** Standard algebraic notation, such as `Nf3`. */
  readonly san: string;
  /** UCI notation, such as `g1f3`. */
  readonly uci: string;
}

/** Why the referee refused a submission. */
export type RejectionReason =
  /** Illegal, ambiguous or unreadable move. */
  | "illegal_move"
  /** A pawn reaches the last rank and the move does not name the new piece. */
  | "promotion_required"
  /** The player answered without a move. */
  | "no_move"
  /** The player asked about the position more times than a turn allows. */
  | "query_limit"
  /** The turn has ended or the game is finished. Never counts as an attempt. */
  | "turn_over";

/** The move was applied. */
export type Accepted = { status: "accepted" } & PlayedMove;

/** Nothing was applied to the board. */
export interface Rejected {
  /** Tells a rejection from an accepted move. */
  status: "rejected";
  /** What was wrong with the submission. */
  reason: RejectionReason;
  /** Attempts before the side forfeits. Absent when the side has no limit. */
  attemptsLeft?: number;
}

/** The referee's answer to a submission. */
export type MoveResult = Accepted | Rejected;

/** A copy of the game at one moment. Later moves do not change it. */
export interface GameSnapshot {
  /** `ready` until the first accepted move, then `active`. */
  readonly status: "ready" | "active" | "finished";
  /** Side to move. */
  readonly turn: Color;
  /** Current position. It does not carry the history that repetition needs. */
  readonly fen: string;
  /** Accepted moves, oldest first. */
  readonly history: readonly PlayedMove[];
  /** Rejected attempts of the side to move in the current turn. */
  readonly illegalAttempts: number;
  /** Present only when `status` is `finished`. */
  readonly outcome?: Outcome;
}

/** The other side. */
export function opponentOf(color: Color): Color {
  return color === "white" ? "black" : "white";
}
