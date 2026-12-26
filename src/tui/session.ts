import type { Color, HumanPlayer, Match } from "../core/index.ts";
import type { PendingRetry } from "../llm/index.ts";

/** Tokens spent by one model in a game, as far as the provider reports them. */
export interface TokenUsage {
  /** Tokens sent, the whole conversation each time. */
  inputTokens: number;
  /** Tokens received. */
  outputTokens: number;
  /** The part of those spent reasoning, as far as the provider reports it. */
  reasoningTokens?: number;
}

/**
 * One game ready to be shown: the user plays white against a model that plays black, or watches two
 * models.
 */
export interface Session {
  /** Not started yet. */
  match: Match;
  /** The white player of the match. Absent when two models play. */
  human?: HumanPlayer;
  /** How the model of each side is called: its player name, or else the model. */
  names: Partial<Record<Color, string>>;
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
