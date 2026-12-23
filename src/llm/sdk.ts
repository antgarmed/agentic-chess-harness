import type {
  LanguageModelV4,
  LanguageModelV4Message,
  LanguageModelV4Prompt,
  LanguageModelV4ReasoningPart,
  LanguageModelV4TextPart,
  LanguageModelV4ToolCallPart,
  SharedV4ProviderOptions,
} from "@ai-sdk/provider";
import {
  ProviderError,
  type Message,
  type ModelProvider,
  type ModelResponse,
  type ToolCall,
} from "./provider.ts";

/** Sends one HTTP request. Has the shape of the global `fetch`. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Settings every provider shares. */
export interface ConnectionOptions {
  /** Limit for one request, the whole answer included. */
  timeoutMs: number;
  /**
   * Sends the reasoning of earlier answers back to the model, which some models need to use tools.
   * Signatures that a provider requires are sent back either way. On by default.
   */
  preserveReasoning?: boolean;
  /** Replaces the global `fetch`, for tests. */
  fetch?: Fetch;
}

/** What differs from one AI SDK provider package to another. */
export interface SdkAdapter extends ConnectionOptions {
  /** Creates the SDK model that makes one request, through `fetch`. */
  model(
    id: string,
    fetch: (input: unknown, init?: RequestInit) => Promise<Response>,
  ): LanguageModelV4;
  /** Kept out of every error message. */
  apiKey?: string | undefined;
  /**
   * Looks at a successful answer before the SDK reads it, and may fix it in place.
   *
   * @returns Why the server failed to answer, when it did.
   */
  inspect(data: Record<string, unknown>): string | undefined;
  /** Leaves out earlier answers with nothing in them, for servers that refuse them. */
  skipEmptyAnswers?: boolean;
}

type ReplayPart =
  LanguageModelV4TextPart | LanguageModelV4ReasoningPart | LanguageModelV4ToolCallPart;

/** The parts of an earlier answer, as kept in `providerData`. */
type AnswerPart =
  | { type: "text" | "reasoning"; text: string; providerOptions?: SharedV4ProviderOptions }
  | (ToolCall & { type: "tool-call"; providerOptions?: SharedV4ProviderOptions });

/**
 * A {@link ModelProvider} on an AI SDK provider package. It calls the model once per request, with
 * no retries or tool loop of the SDK: those belong to the player.
 *
 * HTTP is handled here and not by the SDK, so that failures mean the same for every provider and a
 * failed request is never mistaken for an answer of the model.
 */
export function createSdkProvider(adapter: SdkAdapter): ModelProvider {
  const send: Fetch = adapter.fetch ?? fetch;
  // A server may echo the credentials in an error, which would end up on screen.
  const redact = (text: string) =>
    adapter.apiKey ? text.replaceAll(adapter.apiKey, "[redacted]") : text;

  return {
    async complete(request, signal) {
      signal.throwIfAborted();
      const timeout = AbortSignal.timeout(adapter.timeoutMs);
      let failure: ProviderError | undefined;

      const transport = async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        let status: number;
        let body: string;
        try {
          const response = await send(url, {
            ...init,
            // Turns off the limit of about 300 s that Bun adds, so only `timeoutMs` applies.
            ...({ timeout: false } as object),
          });
          status = response.status;
          body = await response.text();
        } catch (thrown) {
          const detail = thrown instanceof Error ? thrown.message : String(thrown);
          failure = new ProviderError("network", redact(`Cannot reach ${url}: ${detail}`));
          throw failure;
        }
        if (status < 200 || status >= 300) {
          failure = httpError(status, redact(body));
          throw failure;
        }
        let data: Record<string, unknown> | undefined;
        try {
          data = asRecord(JSON.parse(body));
        } catch (cause) {
          failure = new ProviderError("bad_response", "The answer is not JSON", { cause });
          throw failure;
        }
        const why = data && adapter.inspect(data);
        if (why !== undefined) {
          failure = new ProviderError("bad_response", redact(why).slice(0, 300));
          throw failure;
        }
        return Response.json(data ?? null);
      };

      let result;
      try {
        result = await adapter.model(request.model, transport).doGenerate({
          prompt: toPrompt(request.messages, adapter),
          ...(request.tools.length > 0 && {
            tools: request.tools.map((tool) => ({
              type: "function" as const,
              name: tool.name,
              description: tool.description,
              inputSchema: tool.parameters,
            })),
          }),
          abortSignal: AbortSignal.any([signal, timeout]),
        });
      } catch (thrown) {
        signal.throwIfAborted();
        if (timeout.aborted) {
          throw new ProviderError("timeout", `No answer after ${adapter.timeoutMs / 1000} s`);
        }
        if (failure) throw failure;
        const detail = thrown instanceof Error ? thrown.message : String(thrown);
        throw new ProviderError(
          "bad_response",
          redact(`The answer cannot be used: ${detail}`).slice(0, 300),
        );
      }
      signal.throwIfAborted();
      if (result.finishReason.unified === "length") {
        throw new ProviderError("bad_response", "The answer was cut off by the token limit");
      }

      const parts: AnswerPart[] = [];
      for (const part of result.content) {
        if (part.type !== "text" && part.type !== "reasoning" && part.type !== "tool-call")
          continue;
        const options = part.providerMetadata && { providerOptions: part.providerMetadata };
        parts.push(
          part.type === "tool-call"
            ? {
                type: part.type,
                id: part.toolCallId,
                name: part.toolName,
                arguments: part.input,
                ...options,
              }
            : { type: part.type, text: part.text, ...options },
        );
      }
      const text = parts.map((part) => (part.type === "text" ? part.text : "")).join("");
      const input = result.usage.inputTokens.total;
      const output = result.usage.outputTokens.total;
      const response: ModelResponse = {
        ...(text.trim() !== "" && { text }),
        toolCalls: parts.flatMap((part) =>
          part.type === "tool-call"
            ? [{ id: part.id, name: part.name, arguments: part.arguments }]
            : [],
        ),
        providerData: parts,
        ...(input !== undefined &&
          output !== undefined && { usage: { inputTokens: input, outputTokens: output } }),
      };
      return response;
    },
  };
}

function toPrompt(messages: readonly Message[], adapter: SdkAdapter): LanguageModelV4Prompt {
  const names = new Map<string, string>();
  return messages.flatMap((message): LanguageModelV4Message[] => {
    if (message.role === "assistant") {
      for (const call of message.toolCalls) names.set(call.id, wireName(call.name));
      const content = replay(message, adapter.preserveReasoning ?? true);
      if (content.length === 0 && adapter.skipEmptyAnswers) return [];
      return [{ role: "assistant", content }];
    }
    if (message.role === "tool") {
      return [
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: message.toolCallId,
              toolName: names.get(message.toolCallId) ?? "unknown",
              output: { type: "text", value: message.content },
            },
          ],
        },
      ];
    }
    return message.role === "system"
      ? [{ role: "system", content: message.content }]
      : [{ role: "user", content: [{ type: "text", text: message.content }] }];
  });
}

function replay(
  message: Extract<Message, { role: "assistant" }>,
  preserveReasoning: boolean,
): ReplayPart[] {
  // An answer from somewhere else has no parts of its own, only what the port describes.
  const described: AnswerPart[] = [
    ...(message.content === undefined ? [] : [{ type: "text" as const, text: message.content }]),
    ...message.toolCalls.map((call) => ({ type: "tool-call" as const, ...call })),
  ];
  const parts = (message.providerData as AnswerPart[] | undefined) ?? described;
  return parts.flatMap((part): ReplayPart[] => {
    if (part.type === "reasoning" && !preserveReasoning) return [];
    const options = part.providerOptions && { providerOptions: part.providerOptions };
    if (part.type !== "tool-call") return [{ type: part.type, text: part.text, ...options }];
    return [
      {
        type: part.type,
        toolCallId: part.id,
        toolName: wireName(part.name),
        input: wireArguments(part.arguments),
        ...options,
      },
    ];
  });
}

// Servers refuse a whole conversation over one malformed call of the model, on every later request.
// The tool result already tells the model what was wrong.
function wireName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "unknown";
}

function wireArguments(args: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(args)) ?? {};
  } catch {
    return {};
  }
}

function httpError(status: number, body: string): ProviderError {
  let detail = body;
  try {
    const error = asRecord(asRecord(JSON.parse(body))?.["error"]);
    if (typeof error?.["message"] === "string") detail = error["message"];
  } catch {
    // Not JSON: show it as it came.
  }
  const message = `HTTP ${status}: ${detail.trim().slice(0, 300)}`;
  // Google rejects a wrong key with a 400.
  if (status === 401 || status === 403 || body.includes("API_KEY_INVALID"))
    return new ProviderError("auth", message);
  if (status === 429) return new ProviderError("rate_limit", message);
  if (status === 408 || status === 504) return new ProviderError("timeout", message);
  if (status >= 500) return new ProviderError("network", message);
  return new ProviderError("bad_response", message);
}

/** Narrows parsed JSON to an object. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
