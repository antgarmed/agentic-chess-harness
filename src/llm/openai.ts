import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { ProviderError, type ModelProvider } from "./provider.ts";
import { asRecord, createSdkProvider, type ConnectionOptions, type Inspector } from "./sdk.ts";

/** Where and how to reach a Chat Completions endpoint. */
export interface OpenAiCompatibleOptions extends ConnectionOptions {
  /** URL up to the version, such as `http://localhost:11434/v1`. */
  baseUrl: string;
  /** Sent as a bearer token. Local servers usually need none. */
  apiKey?: string;
}

/** A provider for any server with the OpenAI Chat Completions API. No retries. */
export function createOpenAiCompatibleProvider(options: OpenAiCompatibleOptions): ModelProvider {
  const { reasoningEffort } = options;
  return createSdkProvider({
    ...options,
    model: (id, fetch) =>
      createOpenAICompatible({
        name: "openai-compatible",
        baseURL: options.baseUrl.replace(/\/+$/, ""),
        ...(options.apiKey && { apiKey: options.apiKey }),
        fetch: fetch as typeof globalThis.fetch,
        // Without it a streamed answer says nothing about the tokens spent.
        includeUsage: true,
      })(id),
    inspector,
    ...(reasoningEffort !== undefined && {
      providerOptions: () => ({ openaiCompatible: { reasoningEffort } }),
    }),
  });
}

function inspector(): Inspector {
  let finished = false;
  return {
    event(data) {
      // The SDK takes the mere presence of `error` for a failure, and some servers send it empty.
      if (!data["error"]) delete data["error"];
      // Others report a failure as an object of its own.
      if (data["object"] === "error") data["error"] ??= { message: data["message"] };
      // Some add chunks of their own, which the SDK refuses without a list of choices.
      if (!Array.isArray(data["choices"]) && !data["error"]) data["choices"] = [];
      const choice = asRecord((data["choices"] as unknown[] | undefined)?.[0]);
      // Some servers report an upstream failure inside a successful answer. It is not the model's.
      const failure = data["error"] ?? choice?.["error"];
      if (failure || choice?.["finish_reason"] === "error") {
        const detail = asRecord(failure)?.["message"];
        return new ProviderError(
          "bad_response",
          `The server failed: ${typeof detail === "string" ? detail : "no details"}`,
        );
      }
      // Some servers send an empty reason until the last chunk, which the SDK would take as one.
      if (choice?.["finish_reason"] === "") delete choice["finish_reason"];
      if (typeof choice?.["finish_reason"] === "string") finished = true;
      clean(data, asRecord(choice?.["delta"]));
      return undefined;
    },
    end: () =>
      finished
        ? undefined
        : new ProviderError("network", "The answer was cut off before it was complete"),
  };
}

// The SDK refuses a whole answer over fields that compatible servers fill in their own way.
function clean(data: Record<string, unknown>, delta: Record<string, unknown> | undefined): void {
  if (delta) {
    delete delta["role"];
    for (const field of ["reasoning", "reasoning_content"]) {
      if (typeof delta[field] !== "string") delete delta[field];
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
  const calls = delta?.["tool_calls"];
  for (const call of Array.isArray(calls) ? calls : []) {
    const fn = asRecord(asRecord(call)?.["function"]);
    if (fn && fn["arguments"] != null && typeof fn["arguments"] !== "string") {
      fn["arguments"] = JSON.stringify(fn["arguments"]);
    }
  }
}
