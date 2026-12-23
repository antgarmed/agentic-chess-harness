import { createGoogle } from "@ai-sdk/google";
import type { ModelProvider } from "./provider.ts";
import { asRecord, createSdkProvider, type ConnectionOptions } from "./sdk.ts";

/** How to reach the Gemini API of Google AI Studio, which also serves Gemma. */
export interface GoogleOptions extends ConnectionOptions {
  /** API key of AI Studio. */
  apiKey: string;
  /** Replaces the public API, up to the version. */
  baseUrl?: string;
}

/**
 * A provider for the native Gemini API. No streaming, no retries.
 *
 * For Gemma models the SDK sends the system prompt at the start of the first user message.
 */
export function createGoogleProvider(options: GoogleOptions): ModelProvider {
  return createSdkProvider({
    ...options,
    model: (id, fetch) =>
      createGoogle({
        apiKey: options.apiKey,
        ...(options.baseUrl !== undefined && { baseURL: options.baseUrl }),
        fetch: fetch as typeof globalThis.fetch,
      })(id),
    inspect,
    // An answer without parts is refused when it is sent back.
    skipEmptyAnswers: true,
  });
}

/** Reasons to stop that put the answer down to the model, even an empty one. */
const FROM_MODEL = new Set([
  "STOP",
  // Reported as cut off once the SDK has read it.
  "MAX_TOKENS",
  "MALFORMED_FUNCTION_CALL",
  "UNEXPECTED_TOOL_CALL",
]);

// The API can answer 200 with no answer at all, which must not count against the model.
function inspect(data: Record<string, unknown>): string | undefined {
  if (data["error"]) {
    const detail = asRecord(data["error"])?.["message"];
    return `The server failed: ${typeof detail === "string" ? detail : "no details"}`;
  }
  const candidates = data["candidates"];
  const candidate = asRecord(Array.isArray(candidates) ? candidates[0] : undefined);
  if (!candidate) {
    const reason = asRecord(data["promptFeedback"])?.["blockReason"];
    return typeof reason === "string"
      ? `The request was blocked: ${reason}`
      : "The answer has no candidates";
  }
  const reason = candidate["finishReason"];
  const parts = asRecord(candidate["content"])?.["parts"];
  const empty = !Array.isArray(parts) || parts.length === 0;
  if (empty && !(typeof reason === "string" && FROM_MODEL.has(reason))) {
    return `No answer: ${typeof reason === "string" ? reason : "no reason given"}`;
  }
  return undefined;
}
