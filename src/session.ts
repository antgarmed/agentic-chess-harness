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
  type QueryTool,
  type RetryOptions,
  type TokenUsage,
  withRetries,
  withUsage,
} from "./llm/index.ts";
import { createGameRecorder, type PlayerEntry, type SavedGame } from "./record/index.ts";
import type { Session } from "./tui/session.ts";
import { createUciPlayer, describeLimit, type SearchLimit, type UciEngine } from "./uci/index.ts";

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
  /** The sentence of the `custom` goal. */
  customGoal?: string;
  /** The query tools of the model. None by default. */
  tools?: readonly QueryTool[];
  /** What identifies the connection in saved games. Never credentials. */
  connection?: Readonly<Record<string, unknown>>;
}

/** An engine that plays one side. */
export interface EngineSettings {
  /** Name of the player. */
  name: string;
  /** Running, and used by every game of the run. Whoever creates the sessions closes it. */
  engine: UciEngine;
  /** How far it searches for each move. */
  limit: SearchLimit;
}

/** What the games of one run are played with. */
export interface SessionSettings {
  /** The model of each side. A side without a model or an engine is played by the user. */
  models: Partial<Record<Color, ModelSettings>>;
  /** The engine of each side that has one. */
  engines?: Partial<Record<Color, EngineSettings>>;
  /** Rejected attempts in one turn that make a model forfeit. The user has no limit. */
  maxIllegalAttempts: number;
  /** Moves of each side after which a game the user does not play stops. */
  maxMoves?: number;
  /** Queries a turn allows to a model with query tools. 10 by default. */
  maxToolQueries?: number;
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
  /**
   * The first game goes on from here, in its file; the next ones start anew. `models` has to be the
   * ones it was saved with, and so `engines`. A game the user does not play comes back paused.
   */
  resume?: SavedGame;
}

/** The user, as a PGN calls them. */
const HUMAN: PgnPlayer = { name: "Human" };

/** Wires a new game for each call. */
export function createSessionFactory(settings: SessionSettings): () => Session {
  const { models, record, maxIllegalAttempts, detailedRejections = true, retryClock } = settings;
  const { white, black } = models;
  const engines = settings.engines ?? {};
  const taken = {
    white: white !== undefined || engines.white !== undefined,
    black: black !== undefined || engines.black !== undefined,
  };
  const versus = taken.white && taken.black;
  const { maxToolQueries = 10 } = settings;
  const queries = (model: ModelSettings) =>
    model.tools?.length ? { tools: model.tools, maxToolQueries } : {};
  const effort = (model: ModelSettings) =>
    model.reasoningEffort === undefined ? {} : { reasoningEffort: model.reasoningEffort };
  const describeEngine = ({ name, engine, limit }: EngineSettings): PlayerEntry => ({
    type: "uci",
    name,
    ...(engine.name !== undefined && { engine: engine.name }),
    limit,
    options: engine.savedOptions,
  });
  const describe = (model: ModelSettings | undefined, engine?: EngineSettings): PlayerEntry =>
    engine
      ? describeEngine(engine)
      : model
        ? {
            type: "llm",
            ...(model.name !== undefined && { name: model.name }),
            model: model.model,
            ...effort(model),
            ...(model.goal !== undefined && { goal: model.goal }),
            ...(model.customGoal !== undefined && { customGoal: model.customGoal }),
            ...(model.connection !== undefined && { provider: model.connection }),
            maxIllegalAttempts,
            detailedRejections,
            legalMovesOnRejection: model.legalMovesOnRejection ?? true,
            ...queries(model),
          }
        : { type: "human" };

  const pgnPlayer = (color: Color): PgnPlayer => {
    const engine = engines[color];
    if (engine) return { name: engine.name, model: engine.engine.name ?? engine.name };
    const model = models[color];
    return model
      ? { name: model.name ?? model.model, model: model.model, ...effort(model) }
      : HUMAN;
  };
  const names: Partial<Record<Color, string>> = {};
  for (const color of ["white", "black"] as const) {
    const name = engines[color]?.name ?? models[color]?.name ?? models[color]?.model;
    if (name !== undefined) names[color] = name;
  }

  let { resume } = settings;
  return () => {
    const saved = resume;
    resume = undefined;
    const startedAt = saved?.startedAt ?? new Date();
    const human = Object.assign(createHumanPlayer(), {
      color: taken.white ? ("black" as const) : ("white" as const),
    });
    const game =
      saved?.game ??
      createGame({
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
          white: describe(white, engines.white),
          black: describe(black, engines.black),
          ...(versus && { maxMoves: settings.maxMoves }),
        },
        ...(saved && { resume: saved }),
      });
    // The history of the game leads from here to its position now.
    const startFen = saved?.header.fen ?? game.snapshot().fen;
    let onRetry: ((pending: PendingRetry | undefined) => void) | undefined;
    const usage: Partial<Record<Color, TokenUsage>> = { ...saved?.usage };

    function playerOf(color: Color, settings: ModelSettings | undefined) {
      const engine = engines[color];
      if (engine) return createUciPlayer(engine.engine, startFen);
      if (!settings) return human;
      const conversation = saved?.conversations[color];
      // Outside the recorder, so that the file has every attempt.
      const connection = withRetries(
        recorder
          ? recorder.provider(settings.provider, color, conversation?.recorded)
          : settings.provider,
        { ...retryClock, onRetry: (pending) => onRetry?.(pending) },
      );
      const provider = withUsage(
        connection,
        (total) => {
          usage[color] = total;
        },
        usage[color],
      );
      return createLlmPlayer({
        provider,
        model: settings.model,
        ...effort(settings),
        detailedRejections,
        legalMovesOnRejection: settings.legalMovesOnRejection ?? true,
        ...queries(settings),
        ...(settings.goal !== undefined && { goal: settings.goal }),
        ...(settings.customGoal !== undefined && { customGoal: settings.customGoal }),
        ...(versus && { audience: "spectators" }),
        ...(conversation && { history: conversation }),
      });
    }

    const match = createMatch(game, {
      white: playerOf("white", white),
      black: playerOf("black", black),
    });
    // Subscribed first, so a write error is known by the time the interface draws.
    recorder?.watch(match);
    // Watching two players can cost tokens from the first moment, so the user says when.
    if (saved && versus) match.pause();
    return {
      match,
      ...(saved && { past: saved.events }),
      close: () => recorder?.close(),
      resumeId: () => (match.snapshot().game.outcome ? undefined : recorder?.id()),
      names,
      engines: {
        ...(engines.white && { white: describeLimit(engines.white.limit) }),
        ...(engines.black && { black: describeLimit(engines.black.limit) }),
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
          white: pgnPlayer("white"),
          black: pgnPlayer("black"),
          startedAt,
        }),
      recordingError: () => recorder?.failure(),
    };
  };
}
