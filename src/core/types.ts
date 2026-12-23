export type Color = "white" | "black";

export type DrawReason =
  "stalemate" | "insufficient_material" | "threefold_repetition" | "fifty_moves";

export type Outcome =
  | { kind: "checkmate"; winner: Color }
  | { kind: "draw"; reason: DrawReason }
  | { kind: "resignation"; winner: Color }
  | { kind: "illegal_attempts"; winner: Color };

export interface PlayedMove {
  readonly san: string;
  readonly uci: string;
}

export type RejectionReason =
  /** Illegal, ambiguous or unreadable move. */
  | "illegal_move"
  /** A pawn reaches the last rank and the move does not name the new piece. */
  | "promotion_required"
  /** The player answered without a move. */
  | "no_move"
  /** The turn has ended or the game is finished. Never counts as an attempt. */
  | "turn_over";

export type Accepted = { status: "accepted" } & PlayedMove;

export interface Rejected {
  status: "rejected";
  reason: RejectionReason;
  /** Attempts before the side forfeits. Absent when the side has no limit. */
  attemptsLeft?: number;
}

export type MoveResult = Accepted | Rejected;

export interface GameSnapshot {
  readonly status: "ready" | "active" | "finished";
  readonly turn: Color;
  readonly fen: string;
  readonly history: readonly PlayedMove[];
  /** Rejected attempts of the side to move in the current turn. */
  readonly illegalAttempts: number;
  readonly outcome?: Outcome;
}

export function opponentOf(color: Color): Color {
  return color === "white" ? "black" : "white";
}
