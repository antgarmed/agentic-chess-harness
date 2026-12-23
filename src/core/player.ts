import type { GameSnapshot, MoveResult } from "./types.ts";

/** Handle for one turn, owned by the match. It stops working once the turn expires. */
export interface Turn {
  readonly snapshot: GameSnapshot;
  /** A move has been accepted in this turn. */
  readonly moved: boolean;
  /** Nothing is left to do: forfeit, finished game, expired turn or a call after the move. */
  readonly over: boolean;
  play(move: string): MoveResult;
  /** Reports a reply without a move. */
  miss(): MoveResult;
  /** Shown to the user. Never changes the game. */
  comment(text: string): void;
}

export interface Player {
  /** Resolves when the turn is complete. Rejects on technical errors or when aborted. */
  takeTurn(turn: Turn, signal: AbortSignal): Promise<void>;
}
