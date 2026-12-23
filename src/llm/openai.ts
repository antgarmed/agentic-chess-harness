import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { ModelProvider } from "./provider.ts";
import { asRecord, createSdkProvider, type ConnectionOptions } from "./sdk.ts";

/** Where and how to reach a Chat Completions endpoint. */
export interface OpenAiCompatibleOptions extends ConnectionOptions {
  /** URL up to the version, such as `http://localhost:11434/v1`. */
  baseUrl: string;
  /** Sent as a bearer token. Local servers usually need none. */
  apiKey?: string;
}

/** A provider for any server with the OpenAI Chat Completions API. No streaming, no retries. */
export function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): ModelProvider {
  return createSdkProvider({
    ...options,
    model: (id, fetch) =>
      createOpenAICompatible({
        name: "openai-compatible",
        baseURL: options.baseUrl.replace(/\/+$/, ""),
        ...(options.apiKey && { apiKey: options.apiKey }),
        fetch: fetch as typeof globalThis.fetch,
      })(id),
    inspect,
  });
}

function inspect(data: Record<string, unknown>): string | undefined {
  const choices = data["choices"];
  const choice = asRecord(Array.isArray(choices) ? choices[0] : undefined);
  // Some servers report an upstream failure inside a successful answer. It is not the model's.
  const failure = data["error"] ?? choice?.["error"];
  if (failure || choice?.["finish_reason"] === "error") {
    const detail = asRecord(failure)?.["message"];
    return `The server failed: ${typeof detail === "string" ? detail : "no details"}`;
  }
  // The SDK refuses a whole answer over fields that compatible servers fill in their own way.
  const message = asRecord(choice?.["message"]);
  if (message) {
    delete message["role"];
    for (const field of ["reasoning", "reasoning_content"]) {
      if (typeof message[field] !== "string") delete message[field];
    }
  }
  const usage = asRecord(data["usage"]);
  if (
    typeof usage?.["prompt_tokens"] !== "number" ||
    typeof usage["completion_tokens"] !== "number"
  ) {
    delete data["usage"];
  }
  // Some servers send the arguments as an object.
  const calls = message?.["tool_calls"];
  for (const call of Array.isArray(calls) ? calls : []) {
    const fn = asRecord(asRecord(call)?.["function"]);
    if (fn && typeof fn["arguments"] !== "string") {
      fn["arguments"] = JSON.stringify(fn["arguments"] ?? {});
    }
  }
  return undefined;
}
