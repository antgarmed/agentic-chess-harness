import type { LanguageModelV4, SharedV4ProviderOptions } from "@ai-sdk/provider";
import { type AnswerPart, toPrompt } from "./conversation.ts";
import {
  ProviderError,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
  type ReasoningRetention,
} from "./provider.ts";
import { createTransport, type Fetch, type Inspector } from "./transport.ts";

/** Settings every provider shares. */
export interface ConnectionOptions {
  /**
   * Longest silence accepted: until the first content of an answer, and then between one piece and
   * the next. An answer that keeps coming has no total limit, and keep-alives do not count.
   */
  timeoutMs: number;
  /**
   * How long reasoning goes back to the model, which some models need to use tools. Signatures that
   * a provider requires are sent back regardless. `"turn"` by default.
   */
  preserveReasoning?: ReasoningRetention;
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
  /**
   * The credentials, kept out of every error message. Asked for each time, because some change.
   */
  secrets?(): string[];
  /** Creates the inspector of one answer. */
  inspector(): Inspector;
  /** Options of the SDK package for every tool. */
  toolOptions?: SharedV4ProviderOptions;
  /** Names a refused request better than its HTTP status does, when the server says more. */
  httpError?(status: number, body: string): ProviderError | undefined;
  /** Options of the SDK package for requests to a model. */
  providerOptions?(request: ModelRequest): SharedV4ProviderOptions | undefined;
  /** Leaves out earlier answers with nothing in them, for servers that refuse them. */
  skipEmptyAnswers?: boolean;
}

/**
 * A {@link ModelProvider} on an AI SDK provider package. It streams one answer per request, with
 * no retries or tool loop of the SDK: those belong to the player.
 *
 * HTTP is handled by {@link createTransport} and not by the SDK, so that failures mean the same
 * for every provider and a failed request is never mistaken for an answer of the model.
 */
export function createSdkProvider(adapter: SdkAdapter): ModelProvider {
  const send: Fetch = adapter.fetch ?? fetch;
  // A server may echo the credentials in an error, which would end up on screen.
  const redact = (text: string) =>
    (adapter.secrets?.() ?? []).reduce(
      (clean, secret) => (secret ? clean.replaceAll(secret, "[redacted]") : clean),
      text,
    );

  return {
    async complete(request, signal, onProgress) {
      signal.throwIfAborted();
      const silence = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const restartTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(() => silence.abort(), adapter.timeoutMs);
      };
      const cancel = AbortSignal.any([signal, silence.signal]);
      const transport = createTransport({
        send,
        redact,
        cancel,
        inspector: () => adapter.inspector(),
        httpError: (status, body) => adapter.httpError?.(status, body),
      });

      const parts: AnswerPart[] = [];
      let finishReason: string | undefined;
      let input: number | undefined;
      let output: number | undefined;
      let reasoning: number | undefined;
      let started = false;
      const content = () => {
        restartTimer();
        started = true;
        onProgress?.();
      };
      try {
        restartTimer();
        const providerOptions = adapter.providerOptions?.(request);
        const { stream } = await adapter
          .model(request.model, (input, init) => transport.fetch(input, init))
          .doStream({
            prompt: toPrompt(request, adapter),
            ...(request.tools.length > 0 && {
              tools: request.tools.map((tool) => ({
                type: "function" as const,
                name: tool.name,
                description: tool.description,
                inputSchema: tool.parameters,
                ...(adapter.toolOptions && { providerOptions: adapter.toolOptions }),
              })),
            }),
            ...(providerOptions && { providerOptions }),
            abortSignal: cancel,
          });
        /** Text and reasoning still growing, by kind and by the id the SDK gives them. */
        const open = new Map<string, Extract<AnswerPart, { text: string }>>();
        for await (const part of stream) {
          switch (part.type) {
            case "text-start":
            case "text-delta":
            case "text-end":
            case "reasoning-start":
            case "reasoning-delta":
            case "reasoning-end": {
              const type = part.type.startsWith("text") ? "text" : "reasoning";
              const key = `${type}:${part.id}`;
              let block = open.get(key);
              if (!block || part.type.endsWith("-start")) {
                block = { type, text: "" };
                open.set(key, block);
                parts.push(block);
              }
              if (part.providerMetadata) block.providerOptions = part.providerMetadata;
              if ("delta" in part && part.delta !== "") {
                block.text += part.delta;
                content();
              }
              break;
            }
            case "tool-input-start":
            case "tool-input-delta":
              content();
              break;
            case "tool-call":
              parts.push({
                type: part.type,
                id: part.toolCallId,
                name: part.toolName,
                arguments: part.input,
                ...(part.providerMetadata && { providerOptions: part.providerMetadata }),
              });
              content();
              break;
            case "finish":
              finishReason = part.finishReason.unified;
              input = part.usage.inputTokens.total;
              output = part.usage.outputTokens.total;
              reasoning = reportedReasoning(part.usage.raw);
              break;
            case "error":
              throw part.error;
          }
        }
      } catch (thrown) {
        signal.throwIfAborted();
        if (silence.signal.aborted) {
          const seconds = adapter.timeoutMs / 1000;
          throw new ProviderError(
            "timeout",
            started ? `The answer stopped for ${seconds} s` : `No answer after ${seconds} s`,
          );
        }
        const failure = transport.failure();
        if (failure) throw failure;
        const detail =
          thrown instanceof Error ? thrown.message : (JSON.stringify(thrown) ?? String(thrown));
        throw new ProviderError(
          "bad_response",
          redact(`The answer cannot be used: ${detail}`).slice(0, 300),
        );
      } finally {
        clearTimeout(timer);
      }
      signal.throwIfAborted();
      if (finishReason === "length") {
        throw new ProviderError("bad_response", "The answer was cut off by the token limit");
      }

      const text = parts.map((part) => (part.type === "text" ? part.text : "")).join("");
      const response: ModelResponse = {
        ...(text.trim() !== "" && { text }),
        toolCalls: parts.flatMap((part) =>
          part.type === "tool-call"
            ? [{ id: part.id, name: part.name, arguments: part.arguments }]
            : [],
        ),
        providerData: parts,
        ...(input !== undefined &&
          output !== undefined && {
            usage: {
              inputTokens: input,
              outputTokens: output,
              ...(reasoning !== undefined && { reasoningTokens: reasoning }),
            },
          }),
      };
      return response;
    },
  };
}

/**
 * The reasoning tokens of a usage as the server sent it, under any of the three APIs. The count
 * the SDK works out is 0 when the server does not report one, so it cannot be used.
 */
function reportedReasoning(raw: unknown): number | undefined {
  const usage = raw as
    | {
        completion_tokens_details?: { reasoning_tokens?: unknown };
        output_tokens_details?: { reasoning_tokens?: unknown };
        thoughtsTokenCount?: unknown;
      }
    | undefined;
  const count =
    usage?.completion_tokens_details?.reasoning_tokens ??
    usage?.output_tokens_details?.reasoning_tokens ??
    usage?.thoughtsTokenCount;
  return typeof count === "number" ? count : undefined;
}
