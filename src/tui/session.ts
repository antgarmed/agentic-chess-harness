import type { HumanPlayer, Match } from "../core/index.ts";

/** Tokens spent by the model in one game, as far as the provider reports them. */
export interface TokenUsage {
  /** Tokens sent, the whole conversation each time. */
  inputTokens: number;
  /** Tokens received. */
  outputTokens: number;
}

/** One game ready to be shown: the user plays white. */
export interface Session {
  /** Not started yet. */
  match: Match;
  /** The white player of the match. */
  human: HumanPlayer;
  /** Tokens spent so far, or `undefined` if none were reported. */
  usage(): TokenUsage | undefined;
  /** Why the game stopped being saved, if it did. */
  recordingError(): Error | undefined;
}
