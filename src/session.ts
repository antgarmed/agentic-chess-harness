import { createGame, createHumanPlayer, createMatch } from "./core/index.ts";
import {
  createLlmPlayer,
  type ModelProvider,
  type PendingRetry,
  type RetryOptions,
  withRetries,
} from "./llm/index.ts";
import { createGameRecorder } from "./record/index.ts";
import type { Session, TokenUsage } from "./tui/session.ts";

/** What the games of one run are played with. */
export interface SessionSettings {
  /** Connection to the model that plays black. */
  provider: ModelProvider;
  /** Model identifier. */
  model: string;
  /** How much the model is asked to reason. The server decides when absent. */
  reasoningEffort?: string;
  /** Rejected attempts in one turn that make the model forfeit. The user has no limit. */
  maxIllegalAttempts: number;
  /** Saves each game. Without it, games live in memory only. */
  record?: {
    /** Folder of the game files. */
    directory: string;
    /** Version of the program. */
    version: string;
    /** What identifies the connection to the model. Never credentials. */
    connection: Readonly<Record<string, unknown>>;
  };
  /** Whether a rejection repeats the refused move to the model and draws the board. */
  detailedRejections?: boolean;
  /** Replaces the clock that waits between retries of a failed request. */
  retryClock?: Pick<RetryOptions, "now" | "sleep">;
}

/** Wires a new game for each call: the user as white against the model as black. */
export function createSessionFactory(settings: SessionSettings): () => Session {
  const {
    record,
    model,
    reasoningEffort,
    maxIllegalAttempts,
    detailedRejections = true,
    retryClock,
  } = settings;
  const effort = reasoningEffort === undefined ? {} : { reasoningEffort };
  return () => {
    const human = createHumanPlayer();
    const game = createGame({ maxIllegalAttempts: { black: maxIllegalAttempts } });
    const recorder =
      record &&
      createGameRecorder({
        directory: record.directory,
        header: {
          version: record.version,
          fen: game.snapshot().fen,
          white: { type: "human" },
          black: {
            type: "llm",
            model,
            ...effort,
            provider: record.connection,
            maxIllegalAttempts,
            detailedRejections,
          },
        },
      });
    // Outside the recorder, so that the file has every attempt.
    let onRetry: ((pending: PendingRetry | undefined) => void) | undefined;
    const connection = withRetries(
      recorder ? recorder.provider(settings.provider) : settings.provider,
      { ...retryClock, onRetry: (pending) => onRetry?.(pending) },
    );
    let usage: TokenUsage | undefined;
    const provider: ModelProvider = {
      async complete(request, signal, onProgress) {
        const response = await connection.complete(request, signal, onProgress);
        if (response.usage) {
          usage = {
            inputTokens: (usage?.inputTokens ?? 0) + response.usage.inputTokens,
            outputTokens: (usage?.outputTokens ?? 0) + response.usage.outputTokens,
          };
        }
        return response;
      },
    };
    const black = createLlmPlayer({
      provider,
      model,
      ...effort,
      detailedRejections,
    });
    const match = createMatch(game, { white: human, black });
    // Subscribed first, so a write error is known by the time the interface draws.
    recorder?.watch(match);
    return {
      match,
      human,
      usage: () => usage,
      watchRetries: (listener) => {
        onRetry = listener;
      },
      recordingError: () => recorder?.failure(),
    };
  };
}
