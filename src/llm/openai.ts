import {
  ProviderError,
  type Message,
  type ModelProvider,
  type ModelResponse,
  type ToolCall,
} from "./provider.ts";

/** Where and how to reach a Chat Completions endpoint. */
export interface OpenAiCompatibleOptions {
  /** URL up to the version, such as `http://localhost:11434/v1`. */
  baseUrl: string;
  /** Sent as a bearer token. Local servers usually need none. */
  apiKey?: string;
  /** Limit for one request, the whole answer included. */
  timeoutMs: number;
  /** Replaces the global `fetch`, for tests. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

/** A provider for any server with the OpenAI Chat Completions API. No streaming, no retries. */
export function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): ModelProvider {
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const send = options.fetch ?? fetch;
  // A server may echo the credentials in an error, which would end up on screen.
  const redact = (text: string) =>
    options.apiKey ? text.replaceAll(options.apiKey, "[redacted]") : text;

  return {
    async complete(request, signal) {
      signal.throwIfAborted();
      const timeout = AbortSignal.timeout(options.timeoutMs);
      let status: number;
      let body: string;
      try {
        const response = await send(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(options.apiKey && { authorization: `Bearer ${options.apiKey}` }),
          },
          body: JSON.stringify({
            model: request.model,
            messages: request.messages.map(toWireMessage),
            ...(request.tools.length > 0 && {
              tools: request.tools.map((tool) => ({ type: "function", function: tool })),
            }),
          }),
          signal: AbortSignal.any([signal, timeout]),
        });
        status = response.status;
        body = await response.text();
      } catch (thrown) {
        signal.throwIfAborted();
        if (timeout.aborted) {
          throw new ProviderError("timeout", `No answer after ${options.timeoutMs / 1000} s`);
        }
        const detail = thrown instanceof Error ? thrown.message : String(thrown);
        throw new ProviderError("network", redact(`Cannot reach ${url}: ${detail}`));
      }
      if (status < 200 || status >= 300) throw httpError(status, redact(body));
      return parseResponse(body);
    },
  };
}

function toWireMessage(message: Message): Record<string, unknown> {
  if (message.role === "tool") {
    return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  }
  if (message.role !== "assistant") return { ...message };
  const calls = message.toolCalls.map((call) => ({
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: call.arguments },
  }));
  // An empty `tool_calls` list is rejected, and so is `null` content without calls.
  return calls.length > 0
    ? { role: "assistant", content: message.content ?? null, tool_calls: calls }
    : { role: "assistant", content: message.content ?? "" };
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
  if (status === 401 || status === 403) return new ProviderError("auth", message);
  if (status === 429) return new ProviderError("rate_limit", message);
  if (status === 408 || status === 504) return new ProviderError("timeout", message);
  if (status >= 500) return new ProviderError("network", message);
  return new ProviderError("bad_response", message);
}

/** Checks the parts that are used, as compatible servers differ in the rest. */
function parseResponse(body: string): ModelResponse {
  let data: Record<string, unknown> | undefined;
  try {
    data = asRecord(JSON.parse(body));
  } catch (cause) {
    throw new ProviderError("bad_response", "The answer is not JSON", { cause });
  }
  const choices = data?.["choices"];
  const choice = asRecord(Array.isArray(choices) ? choices[0] : undefined);
  const message = asRecord(choice?.["message"]);
  if (!message) throw new ProviderError("bad_response", "The answer has no message");
  if (choice?.["finish_reason"] === "length") {
    throw new ProviderError("bad_response", "The answer was cut off by the token limit");
  }

  const content = message["content"];
  const usage = asRecord(data?.["usage"]);
  const input = usage?.["prompt_tokens"];
  const output = usage?.["completion_tokens"];
  const calls = message["tool_calls"];
  return {
    ...(typeof content === "string" && content.trim() !== "" && { text: content }),
    toolCalls: Array.isArray(calls) ? calls.map(parseToolCall) : [],
    ...(typeof input === "number" &&
      typeof output === "number" && { usage: { inputTokens: input, outputTokens: output } }),
  };
}

function parseToolCall(value: unknown): ToolCall {
  const call = asRecord(value);
  const fn = asRecord(call?.["function"]);
  const name = fn?.["name"];
  if (typeof name !== "string") {
    throw new ProviderError("bad_response", "A tool call has no function name");
  }
  const args = fn?.["arguments"];
  const id = call?.["id"];
  return {
    // Some servers send no id, and the result must still point to its call.
    id: typeof id === "string" && id !== "" ? id : crypto.randomUUID(),
    name,
    arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
