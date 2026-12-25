/** A tool the model may call. It says nothing about chess: the caller defines it. */
export interface ToolDefinition {
  /** Name the model uses to call it. */
  name: string;
  /** What it does, written for the model. */
  description: string;
  /** JSON Schema of its arguments. */
  parameters: Record<string, unknown>;
}

/** A call the model asked for. */
export interface ToolCall {
  /** Links the call to its result. */
  id: string;
  /** Tool being called. It may not exist. */
  name: string;
  /** Arguments as the model wrote them, expected to be JSON but not checked. */
  arguments: string;
}

/** One entry of a conversation. */
export type Message =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content?: string;
      toolCalls: readonly ToolCall[];
      /** The `providerData` of the response this message records. */
      providerData?: unknown;
    }
  | { role: "tool"; toolCallId: string; content: string };

/**
 * How long the reasoning of an answer is sent back to the model: until its turn ends, for the whole
 * game, or never.
 */
export type ReasoningRetention = "turn" | "game" | "off";

/** Everything sent to the model. Providers keep no state between requests. */
export interface ModelRequest {
  /** Model identifier, as the provider names it. */
  model: string;
  /**
   * How much the model is asked to reason, such as `"low"`. Each model takes its own levels.
   * Without it nothing is sent, and the server decides.
   */
  reasoningEffort?: string;
  /** The whole conversation, oldest first. Every tool call is followed by its result. */
  messages: readonly Message[];
  /**
   * Index in `messages` of the first message of the current turn; what comes before belongs to
   * earlier turns. Without it, the whole conversation is one turn.
   */
  turnStart?: number;
  /** Tools the model may call. */
  tools: readonly ToolDefinition[];
}

/** What the model answered. */
export interface ModelResponse {
  /** Free text, absent when there is none. */
  text?: string;
  /** Tools to run, in order. */
  toolCalls: ToolCall[];
  /**
   * What the provider needs to send this answer back, such as reasoning or signatures. Only the
   * provider that made it reads it: callers keep it with the message, untouched.
   */
  providerData?: unknown;
  /** Tokens spent, when the provider reports them. */
  usage?: {
    inputTokens: number;
    outputTokens: number;
    /** The part of `outputTokens` spent reasoning. Absent when the provider does not say. */
    reasoningTokens?: number;
  };
}

/** A connection to a model. */
export interface ModelProvider {
  /**
   * Asks the model for its next message. The answer arrives whole.
   *
   * @param onProgress - Called for each piece of content as it arrives (reasoning, text or a tool
   *   call), so that a caller can tell a silent model from one that is answering, and see that it
   *   still is. Never called when no content arrives.
   * @throws {@link ProviderError} When no usable answer arrives.
   * @throws The reason of `signal` when it aborts.
   */
  complete(
    request: ModelRequest,
    signal: AbortSignal,
    onProgress?: () => void,
  ): Promise<ModelResponse>;
}

/** Kind of technical failure. None of them counts against the model. */
export type ProviderErrorCode = "auth" | "rate_limit" | "timeout" | "network" | "bad_response";

/** A technical failure of the provider, with a message fit to show to the user. */
export class ProviderError extends Error {
  override readonly name = "ProviderError";
  /** What kind of failure it was. */
  readonly code: ProviderErrorCode;

  /** Sending the same request again cannot work, so it is not retried. */
  readonly permanent: boolean;

  /** Creates the error. `message` must never contain credentials. */
  constructor(
    code: ProviderErrorCode,
    message: string,
    options?: ErrorOptions & { permanent?: boolean },
  ) {
    super(message, options);
    this.code = code;
    this.permanent = options?.permanent ?? false;
  }
}
