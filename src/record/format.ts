/**
 * The lines of a game file, one type for each. {@link LOG_VERSION} changes when the meaning of an
 * existing line does.
 */
import type { Color, Outcome, RejectionReason } from "../core/index.ts";
import type {
  Goal,
  Message,
  ModelResponse,
  ProviderErrorCode,
  QueryTool,
  ToolDefinition,
} from "../llm/index.ts";
import type { SearchLimit, UciValue } from "../uci/index.ts";

/** Version of the file format. It changes when an existing line changes its meaning. */
export const LOG_VERSION = 1;

/** Who plays a side. */
export type PlayerEntry =
  | { type: "human" }
  | {
      type: "uci";
      name: string;
      /** What the engine calls itself. */
      engine?: string;
      limit: SearchLimit;
      /** Those that do not take text. The path of the program is never saved. */
      options: Readonly<Record<string, UciValue>>;
    }
  | {
      type: "llm";
      name?: string;
      model: string;
      reasoningEffort?: string;
      goal?: Goal;
      /** The sentence of the `custom` goal. */
      customGoal?: string;
      /** What identifies the connection. Never credentials. */
      provider?: Readonly<Record<string, unknown>>;
      maxIllegalAttempts: number;
      detailedRejections: boolean;
      legalMovesOnRejection: boolean;
      /** Its query tools. Absent when it has none. */
      tools?: readonly QueryTool[];
      /** Queries a turn allows, for a model with query tools. */
      maxToolQueries?: number;
    };

/** What identifies a game, known before it starts. It must never hold credentials. */
export interface GameHeader {
  /** Version of the program. */
  version: string;
  /** Starting position. */
  fen: string;
  white: PlayerEntry;
  black: PlayerEntry;
  /** Moves of each side after which the game stops. Only in a game the user does not play. */
  maxMoves?: number;
}

/** One line of a game file, without the `time` that every line also has. */
export type GameLine =
  /** The game was taken up again, by this version of the program. */
  | { type: "game_resumed"; version: string }
  | ({ type: "game_started"; v: typeof LOG_VERSION } & GameHeader)
  | {
      type: "model_request";
      color: Color;
      /** Only the messages that are new. Answers of the model have their own line. */
      messages: readonly Exclude<Message, { role: "assistant" }>[];
      /** Only in the first request of a conversation. */
      tools?: readonly ToolDefinition[];
    }
  | ({
      type: "model_response";
      color: Color;
      /** How long the answer took. */
      ms: number;
    } & Pick<ModelResponse, "text" | "toolCalls" | "providerData" | "usage">)
  | {
      type: "model_error";
      color: Color;
      /** `cancelled` when the user left the request. Absent when the failure is not the provider's. */
      code?: ProviderErrorCode | "cancelled";
      message?: string;
      ms: number;
    }
  | { type: "move_played"; color: Color; san: string; uci: string; fen: string }
  | {
      type: "move_rejected";
      color: Color;
      /** What was sent instead of a legal move, if anything. */
      input?: string;
      reason: RejectionReason;
      attemptsLeft?: number;
    }
  /** A query of a model and what it was answered. */
  | { type: "tool_call"; color: Color; name: string; arguments: string; result: string }
  /** What the user said to the model of `color`. Its answer is a `comment`. */
  | { type: "chat"; color: Color; text: string }
  | { type: "comment"; color: Color; text: string }
  | { type: "game_finished"; outcome: Outcome; fen: string };
