import { createGoogle } from "@ai-sdk/google";
import { ProviderError, type ModelProvider } from "./provider.ts";
import { asRecord, createSdkProvider, type ConnectionOptions, type Inspector } from "./sdk.ts";

/** How to reach the Gemini API of Google AI Studio, which also serves Gemma. */
export interface GoogleOptions extends ConnectionOptions {
  /** API key of AI Studio. */
  apiKey: string;
  /** Replaces the public API, up to the version. */
  baseUrl?: string;
}

/**
 * A provider for the native Gemini API. No retries.
 *
 * Models that think are asked for summaries of their thoughts, which is how a long thought shows
 * that the model is answering.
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
    inspector,
    providerOptions: ({ model, reasoningEffort }) => {
      const thinkingConfig = {
        // Other models refuse the whole request over this option.
        ...(THINKS.test(model) && { includeThoughts: true }),
        ...(reasoningEffort !== undefined && { thinkingLevel: reasoningEffort }),
      };
      return Object.keys(thinkingConfig).length > 0 ? { google: { thinkingConfig } } : undefined;
    },
    // An answer without parts is refused when it is sent back.
    skipEmptyAnswers: true,
  });
}

/** Model ids that accept a thinking configuration. */
const THINKS = /^(models\/)?(gemini-(2\.5|[3-9])|gemma-[4-9])/;

/** Reasons to stop that put the answer down to the model, even an empty one. */
const FROM_MODEL = new Set([
  "STOP",
  // Reported as cut off once the SDK has read it.
  "MAX_TOKENS",
  "MALFORMED_FUNCTION_CALL",
  "UNEXPECTED_TOOL_CALL",
]);

// The API can answer 200 with no answer at all, which must not count against the model.
function inspector(): Inspector {
  const failed = (why: string) => new ProviderError("bad_response", why);
  let answered = false;
  let empty = true;
  let reason: string | undefined;
  let blocked: string | undefined;
  return {
    event(data) {
      if (data["error"]) {
        const detail = asRecord(data["error"])?.["message"];
        return failed(`The server failed: ${typeof detail === "string" ? detail : "no details"}`);
      }
      const block = asRecord(data["promptFeedback"])?.["blockReason"];
      if (typeof block === "string") blocked = block;
      const candidates = data["candidates"];
      const candidate = asRecord(Array.isArray(candidates) ? candidates[0] : undefined);
      if (!candidate) return undefined;
      answered = true;
      if (typeof candidate["finishReason"] === "string") reason = candidate["finishReason"];
      const parts = asRecord(candidate["content"])?.["parts"];
      if (Array.isArray(parts) && parts.length > 0) empty = false;
      return undefined;
    },
    end() {
      if (!answered) {
        return failed(
          blocked === undefined
            ? "The answer has no candidates"
            : `The request was blocked: ${blocked}`,
        );
      }
      if (reason === undefined) {
        return empty
          ? failed("No answer: no reason given")
          : new ProviderError("network", "The answer was cut off before it was complete");
      }
      return empty && !FROM_MODEL.has(reason) ? failed(`No answer: ${reason}`) : undefined;
    },
  };
}
