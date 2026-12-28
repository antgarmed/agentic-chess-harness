import type { GameSnapshot, MoveResult } from "./types.ts";

/** How far a player is with what it was asked: nothing back yet, or an answer on its way. */
export type Activity = "waiting" | "thinking";

/** A question about the position that did not move anything. */
export interface Query {
  /** What was asked, such as `get_attackers`. */
  readonly name: string;
  /** Its arguments, as the player wrote them. */
  readonly arguments: string;
  /** The answer it got. */
  readonly result: string;
}

/** Handle for one turn, owned by the match. It stops working once the turn expires. */
export interface Turn {
  /** The game now, not as it was when the turn started. */
  readonly snapshot: GameSnapshot;
  /** A move has been accepted in this turn. */
  readonly moved: boolean;
  /** Nothing is left to do: forfeit, finished game, expired turn or a call after the move. */
  readonly over: boolean;
  /** Submits a move. Only one can be accepted; later calls return `turn_over`. */
  play(move: string): MoveResult;
  /**
   * Reports a reply without a move, or a query over the limit. `input` is what was sent instead, if
   * anything, to show it.
   */
  miss(input?: string, reason?: "no_move" | "query_limit"): MoveResult;
  /** Tells what the player asked about the position and what it got. Never changes the game. */
  queried(query: Query): void;
  /**
   * Tells the user what the player is doing. Reporting the same again is a sign that it is still
   * at it. Never changes the game, and players that answer at once need not call it.
   */
  report(activity: Activity): void;
  /** Shown to the user. Never changes the game. */
  comment(text: string): void;
}

/** Whoever plays a side: a human, a model or a script. The match treats them all alike. */
export interface Player {
  /**
   * Is given its turn as soon as the opponent has moved, while the opponent is still closing its
   * own, instead of once it has. For a player that does not need what is said after a move.
   */
  readonly immediate?: true;
  /**
   * Resolves when the turn is complete, which may be after the move, for instance to comment.
   * Rejects on technical errors or when `signal` aborts. Before a move, a rejection pauses the
   * match; after it, the move stands. Calls on an expired turn have no effect.
   */
  takeTurn(turn: Turn, signal: AbortSignal): Promise<void>;
  /**
   * Answers a message from the user, without playing. Only players that can talk have it. It never
   * changes the game, and a player takes care of not doing it while it takes a turn.
   *
   * @param game - The game as it is when called, which can be later than when the message was sent.
   * @returns What it says, or `undefined` if it says nothing.
   */
  reply?(
    message: string,
    game: () => GameSnapshot,
    signal: AbortSignal,
  ): Promise<string | undefined>;
}
