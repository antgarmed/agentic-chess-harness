import type { Color, HumanPlayer, Match, MatchEvent } from "../core/index.ts";
import type { PendingRetry, TokenUsage } from "../llm/index.ts";

/**
 * One game ready to be shown: the user plays one side against a model, or watches two models.
 */
export interface Session {
  /** Not started yet. */
  match: Match;
  /** What happened before, oldest first, in a resumed game. */
  past?: readonly MatchEvent[];
  /** Gives up what the game holds, such as its file, once it is left. */
  close?(): void;
  /** What `--resume` takes to go on with this game. `undefined` if it cannot be resumed. */
  resumeId?(): string | undefined;
  /** The player of the user and its side. Absent when two models play. */
  human?: HumanPlayer & { readonly color: Color };
  /** How the model or engine of each side is called: its player name, or else the model. */
  names: Partial<Record<Color, string>>;
  /** The limit of each side played by an engine, in words. */
  engines?: Partial<Record<Color, string>>;
  /** Tokens spent so far by a side, or `undefined` if none were reported. */
  usage(color: Color): TokenUsage | undefined;
  /** Whether the model of a side gets the legal moves when its move is rejected. */
  listsLegalMoves(color: Color): boolean;
  /**
   * Calls `listener` when a failed request starts waiting to be sent again, and with `undefined`
   * when the wait ends. There is one listener; a later call replaces it.
   */
  watchRetries(listener: (pending: PendingRetry | undefined) => void): void;
  /** The game so far in Portable Game Notation, with who played and how it ended. */
  pgn(): string;
  /** Why the game stopped being saved, if it did. */
  recordingError(): Error | undefined;
}
