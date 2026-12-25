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
  type ModelRequest,
  type ModelResponse,
  type ReasoningRetention,
  type ToolCall,
} from "./provider.ts";

/** Sends one HTTP request. Has the shape of the global `fetch`. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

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
  /** Kept out of every error message. */
  apiKey?: string | undefined;
  /** A credential that changes over time, kept out of error messages like `apiKey`. */
  secret?(): string | undefined;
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

/** Watches the events of one streamed answer, to tell failures of the server from answers. */
export interface Inspector {
  /**
   * Looks at one event before the SDK reads it, and may fix it in place.
   *
   * @returns The failure the event reports, if it does.
   */
  event(data: Record<string, unknown>): ProviderError | undefined;
  /** @returns Why the answer as a whole is no answer, once the stream is over. */
  end(): ProviderError | undefined;
}

type ReplayPart =
  LanguageModelV4TextPart | LanguageModelV4ReasoningPart | LanguageModelV4ToolCallPart;

/** The parts of an earlier answer, as kept in `providerData`. */
type AnswerPart =
  | { type: "text" | "reasoning"; text: string; providerOptions?: SharedV4ProviderOptions }
  | (ToolCall & { type: "tool-call"; providerOptions?: SharedV4ProviderOptions });

/**
 * A {@link ModelProvider} on an AI SDK provider package. It streams one answer per request, with
 * no retries or tool loop of the SDK: those belong to the player.
 *
 * HTTP is handled here and not by the SDK, so that failures mean the same for every provider and a
 * failed request is never mistaken for an answer of the model.
 */
export function createSdkProvider(adapter: SdkAdapter): ModelProvider {
  const send: Fetch = adapter.fetch ?? fetch;
  // A server may echo the credentials in an error, which would end up on screen.
  const redact = (text: string) =>
    [adapter.apiKey, adapter.secret?.()].reduce<string>(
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
      let failure: ProviderError | undefined;

      const fail = (error: ProviderError) => {
        failure = new ProviderError(error.code, redact(error.message).slice(0, 320), {
          cause: error.cause,
          permanent: error.permanent,
        });
        return failure;
      };
      const unreachable = (url: string, thrown: unknown) => {
        const detail = thrown instanceof Error ? thrown.message : String(thrown);
        return fail(new ProviderError("network", `Cannot reach ${url}: ${detail}`));
      };

      const transport = async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        let response: Response;
        // Set when the body is not a stream of events, which is read whole.
        let whole: string | undefined;
        try {
          response = await send(url, {
            ...init,
            signal: cancel,
            // Turns off the limit of about 300 s that Bun adds, so only `timeoutMs` applies.
            ...({ timeout: false } as object),
          });
          const json = response.headers.get("content-type")?.includes("application/json");
          if (!response.ok || json || !response.body) whole = await response.text();
        } catch (thrown) {
          // A `fetch` that prepares the request, such as with a token, says itself what failed.
          if (thrown instanceof ProviderError) throw (failure = thrown);
          throw unreachable(url, thrown);
        }
        if (!response.ok) {
          const body = redact(whole ?? "");
          failure = adapter.httpError?.(response.status, body) ?? httpError(response.status, body);
          throw failure;
        }
        const inspector = adapter.inspector();
        if (whole !== undefined || !response.body) {
          // Some servers report a failure as plain JSON, even to a request for a stream.
          const data = parseObject(whole ?? "");
          throw fail(
            (data && inspector.event(data)) ??
              new ProviderError("bad_response", "The server did not stream the answer"),
          );
        }
        const events = inspectEvents(response.body, inspector, cancel, fail, (thrown) =>
          unreachable(url, thrown),
        );
        return new Response(events, { headers: response.headers });
      };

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
        const { stream } = await adapter.model(request.model, transport).doStream({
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

/**
 * Passes on the server-sent events of `source`, after `inspector` has seen each one. The stream
 * errors with a {@link ProviderError} when the server fails or stops before the answer is complete.
 * It ends at `[DONE]`, even if the server keeps the connection open.
 */
function inspectEvents(
  source: ReadableStream<Uint8Array>,
  inspector: Inspector,
  cancel: AbortSignal,
  fail: (error: ProviderError) => ProviderError,
  unreachable: (thrown: unknown) => ProviderError,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  // Not every body ends by itself when the request is aborted.
  const aborted = new Promise<never>((_, reject) => {
    const abort = () => reject(new Error("Aborted"));
    if (cancel.aborted) abort();
    cancel.addEventListener("abort", abort, { once: true });
  });
  aborted.catch(() => {});
  let buffer = "";
  let events = 0;

  /** The event to pass on, `""` for one without data, or `undefined` at the end of the answer. */
  function inspect(event: string): string | undefined {
    const data = event
      .split(/\r?\n/)
      .flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trimStart()] : []))
      .join("\n");
    if (data === "") return "";
    events += 1;
    if (data === "[DONE]") return undefined;
    const parsed = parseObject(data);
    if (!parsed) throw fail(new ProviderError("bad_response", "The answer is not JSON"));
    const failure = inspector.event(parsed);
    if (failure) throw fail(failure);
    return `data: ${JSON.stringify(parsed)}\n\n`;
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await Promise.race([reader.read(), aborted]).catch(
            (thrown: unknown) => {
              throw unreachable(thrown);
            },
          );
          buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
          const complete = buffer.split(/\r?\n\r?\n/);
          // The last event of a stream may lack its blank line.
          buffer = done ? "" : (complete.pop() ?? "");
          let out = "";
          let over = done;
          for (const event of complete) {
            const passed = inspect(event);
            if (passed === undefined) {
              over = true;
              break;
            }
            out += passed;
          }
          if (out !== "") controller.enqueue(encoder.encode(out));
          if (over) {
            if (events === 0)
              throw fail(new ProviderError("bad_response", "The server did not stream the answer"));
            const failure = inspector.end();
            if (failure) throw fail(failure);
            controller.close();
            void reader.cancel().catch(() => {});
            return;
          }
          if (out !== "") return;
        }
      } catch (thrown) {
        void reader.cancel().catch(() => {});
        controller.error(thrown);
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function toPrompt(
  { messages, turnStart = 0 }: ModelRequest,
  adapter: SdkAdapter,
): LanguageModelV4Prompt {
  const retention = adapter.preserveReasoning ?? "turn";
  const names = new Map<string, string>();
  return messages.flatMap((message, index): LanguageModelV4Message[] => {
    if (message.role === "assistant") {
      for (const call of message.toolCalls) names.set(call.id, wireName(call.name));
      const reasoning = retention === "game" || (retention === "turn" && index >= turnStart);
      const content = replay(message, reasoning);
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
  withReasoning: boolean,
): ReplayPart[] {
  // An answer from somewhere else has no parts of its own, only what the port describes.
  const described: AnswerPart[] = [
    ...(message.content === undefined ? [] : [{ type: "text" as const, text: message.content }]),
    ...message.toolCalls.map((call) => ({ type: "tool-call" as const, ...call })),
  ];
  const parts = (message.providerData as AnswerPart[] | undefined) ?? described;
  return parts.flatMap((part): ReplayPart[] => {
    if (part.type === "reasoning" && !withReasoning) return [];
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
  // Any other 4xx refuses the request itself, such as an unknown model.
  return new ProviderError("bad_response", message, { permanent: status >= 400 });
}

/** Narrows parsed JSON to an object. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
