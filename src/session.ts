import {
  createGame,
  createHumanPlayer,
  createMatch,
  toPgn,
  type Color,
  type PgnPlayer,
} from "./core/index.ts";
import {
  createLlmPlayer,
  type Goal,
  type ModelProvider,
  type PendingRetry,
  type RetryOptions,
  withRetries,
} from "./llm/index.ts";
import { createGameRecorder } from "./record/index.ts";
import type { Session, TokenUsage } from "./tui/session.ts";

/** A model that plays one side. */
export interface ModelSettings {
  /** Name of the player, if it has one. */
  name?: string;
  /** Connection to the model. */
  provider: ModelProvider;
  /** Model identifier. */
  model: string;
  /** How much the model is asked to reason. The server decides when absent. */
  reasoningEffort?: string;
  /** Whether a rejection lists the legal moves to this model. On by default. */
  legalMovesOnRejection?: boolean;
  /** What the model is told it is playing for. */
  goal?: Goal;
  /** What identifies the connection in saved games. Never credentials. */
  connection?: Readonly<Record<string, unknown>>;
}

/** What the games of one run are played with. */
export interface SessionSettings {
  /** The model of each side. A side without one is played by the user. */
  models: Partial<Record<Color, ModelSettings>>;
  /** Rejected attempts in one turn that make a model forfeit. The user has no limit. */
  maxIllegalAttempts: number;
  /** Moves of each side after which a game between two models stops. */
  maxMoves?: number;
  /** Saves each game. Without it, games live in memory only. */
  record?: {
    /** Folder of the game files. */
    directory: string;
    /** Version of the program. */
    version: string;
  };
  /** Whether a rejection repeats the refused move to the model and draws the board. */
  detailedRejections?: boolean;
  /** Replaces the clock that waits between retries of a failed request. */
  retryClock?: Pick<RetryOptions, "now" | "sleep">;
}

/** The user, as a PGN calls them. */
const HUMAN: PgnPlayer = { name: "Human" };

/** Wires a new game for each call. */
export function createSessionFactory(settings: SessionSettings): () => Session {
  const { models, record, maxIllegalAttempts, detailedRejections = true, retryClock } = settings;
  const { white, black } = models;
  const versus = white !== undefined && black !== undefined;
  const effort = (model: ModelSettings) =>
    model.reasoningEffort === undefined ? {} : { reasoningEffort: model.reasoningEffort };
  const describe = (model: ModelSettings | undefined) =>
    model
      ? {
          type: "llm",
          ...(model.name !== undefined && { name: model.name }),
          model: model.model,
          ...effort(model),
          ...(model.goal !== undefined && { goal: model.goal }),
          provider: model.connection,
          maxIllegalAttempts,
          detailedRejections,
          legalMovesOnRejection: model.legalMovesOnRejection ?? true,
        }
      : { type: "human" };

  const pgnPlayer = (model: ModelSettings | undefined): PgnPlayer =>
    model ? { name: model.name ?? model.model, model: model.model, ...effort(model) } : HUMAN;

  return () => {
    const startedAt = new Date();
    const human = createHumanPlayer();
    const game = createGame({
      maxIllegalAttempts: {
        ...(white && { white: maxIllegalAttempts }),
        ...(black && { black: maxIllegalAttempts }),
      },
      ...(versus && settings.maxMoves !== undefined && { maxMoves: settings.maxMoves }),
    });
    const recorder =
      record &&
      createGameRecorder({
        directory: record.directory,
        header: {
          version: record.version,
          fen: game.snapshot().fen,
          white: describe(white),
          black: describe(black),
          ...(versus && { maxMoves: settings.maxMoves }),
        },
      });
    let onRetry: ((pending: PendingRetry | undefined) => void) | undefined;
    const usage: Partial<Record<Color, TokenUsage>> = {};

    function playerOf(color: Color, settings: ModelSettings | undefined) {
      if (!settings) return human;
      // Outside the recorder, so that the file has every attempt.
      const connection = withRetries(
        recorder ? recorder.provider(settings.provider, color) : settings.provider,
        { ...retryClock, onRetry: (pending) => onRetry?.(pending) },
      );
      const provider: ModelProvider = {
        async complete(request, signal, onProgress) {
          const response = await connection.complete(request, signal, onProgress);
          if (response.usage) {
            const spent = usage[color]?.reasoningTokens;
            const { reasoningTokens } = response.usage;
            usage[color] = {
              ...((spent ?? reasoningTokens) !== undefined && {
                reasoningTokens: (spent ?? 0) + (reasoningTokens ?? 0),
              }),
              inputTokens: (usage[color]?.inputTokens ?? 0) + response.usage.inputTokens,
              outputTokens: (usage[color]?.outputTokens ?? 0) + response.usage.outputTokens,
            };
          }
          return response;
        },
      };
      return createLlmPlayer({
        provider,
        model: settings.model,
        ...effort(settings),
        detailedRejections,
        legalMovesOnRejection: settings.legalMovesOnRejection ?? true,
        ...(settings.goal !== undefined && { goal: settings.goal }),
        ...(versus && { audience: "spectators" }),
      });
    }

    const match = createMatch(game, {
      white: playerOf("white", white),
      black: playerOf("black", black),
    });
    // Subscribed first, so a write error is known by the time the interface draws.
    recorder?.watch(match);
    return {
      match,
      names: {
        ...(white && { white: white.name ?? white.model }),
        ...(black && { black: black.name ?? black.model }),
      },
      ...(!versus && { human }),
      usage: (color) => usage[color],
      listsLegalMoves: (color) => {
        const model = models[color];
        return model !== undefined && (model.legalMovesOnRejection ?? true);
      },
      watchRetries: (listener) => {
        onRetry = listener;
      },
      pgn: () =>
        toPgn(match.snapshot().game, {
          white: pgnPlayer(white),
          black: pgnPlayer(black),
          startedAt,
        }),
      recordingError: () => recorder?.failure(),
    };
  };
}
