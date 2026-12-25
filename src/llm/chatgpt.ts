/**
 * OpenAI's Responses API paid with the user's ChatGPT plan, which accepts only part of it. See
 * https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations
 */
import { createOpenAI } from "@ai-sdk/openai";
import { ProviderError, type ModelProvider } from "./provider.ts";
import {
  asRecord,
  createSdkProvider,
  type ConnectionOptions,
  type Fetch,
  type Inspector,
} from "./sdk.ts";

/** How to reach OpenAI with a ChatGPT sign-in. */
export interface ChatGptProviderOptions extends ConnectionOptions {
  /**
   * The token of the signed-in account, asked for on every request because it expires. What it
   * throws pauses the game, unless it has `transient: true`, which is retried.
   */
  accessToken(): Promise<string>;
}

const USAGE = "https://chatgpt.com/settings/usage";

/**
 * A provider for the models of a ChatGPT plan. No retries.
 *
 * Nothing is stored on OpenAI's side, so the reasoning comes back encrypted and is sent again with
 * the conversation. A spent plan is a {@link ProviderError} that is not retried.
 */
export function createChatGptProvider(options: ChatGptProviderOptions): ModelProvider {
  const send: Fetch = options.fetch ?? fetch;
  let token: string | undefined;

  const authorized: Fetch = async (url, init) => {
    try {
      token = await options.accessToken();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const transient = (error as { transient?: boolean }).transient === true;
      throw new ProviderError(transient ? "network" : "auth", message);
    }
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    return send(url, { ...init, headers });
  };

  return createSdkProvider({
    ...options,
    fetch: authorized,
    secret: () => token,
    model: (id, fetch) =>
      createOpenAI({
        // Replaced on the way out. Without it the SDK looks for `OPENAI_API_KEY`.
        apiKey: "chatgpt",
        baseURL: "https://api.openai.com/v1",
        fetch: fetch as typeof globalThis.fetch,
      }).responses(id),
    inspector,
    // The plan takes function tools only inside a namespace.
    toolOptions: {
      openai: { namespace: { name: "harness", description: "Tools of the harness" } },
    },
    httpError: (_status, body) => planError(body),
    providerOptions: ({ reasoningEffort }) => ({
      openai: {
        store: false,
        // Every model of a plan reasons, also the ones this SDK does not know yet. It also sends
        // the system prompt as a developer message, the only kind the plan accepts.
        forceReasoning: true,
        // Shows that a long thought is going somewhere, so that it is not taken for silence.
        reasoningSummary: "auto",
        ...(reasoningEffort !== undefined && { reasoningEffort }),
        // Some models ignore the reasoning of earlier turns unless asked to use it.
        ...(options.preserveReasoning === "game" && { reasoningContext: "all_turns" }),
      },
    }),
  });
}

/** The failures that only a plan has, told apart by the code in an error object. */
function planError(body: string): ProviderError | undefined {
  let code: unknown;
  try {
    code = asRecord(asRecord(JSON.parse(body))?.["error"])?.["code"];
  } catch {
    return undefined;
  }
  return codeError(code);
}

function codeError(code: unknown): ProviderError | undefined {
  if (code === "subscription_sharing_usage_limit_exceeded") {
    return new ProviderError(
      "rate_limit",
      `Your ChatGPT plan's limit is reached. See ${USAGE} and /retry later`,
      { permanent: true },
    );
  }
  if (code === "subscription_sharing_user_not_eligible") {
    return new ProviderError("auth", "Your ChatGPT account cannot use its plan here");
  }
  return undefined;
}

function inspector(): Inspector {
  let finished = false;
  return {
    event(data) {
      const type = data["type"];
      const response = asRecord(data["response"]);
      if (type === "error" || type === "response.failed") {
        // An `error` event has its fields at the top or in an object, depending on the server.
        const error = asRecord(response?.["error"] ?? data["error"]) ?? data;
        const detail = error["message"];
        return (
          codeError(error["code"]) ??
          new ProviderError(
            "bad_response",
            `The server failed: ${typeof detail === "string" ? detail : "no details"}`,
          )
        );
      }
      if (type === "response.incomplete") {
        const reason = asRecord(response?.["incomplete_details"])?.["reason"];
        // Running out of tokens is reported as such once the SDK has read it.
        if (reason !== "max_output_tokens") {
          return new ProviderError(
            "bad_response",
            `No answer: ${typeof reason === "string" ? reason : "no reason given"}`,
          );
        }
      }
      if (type === "response.completed" || type === "response.incomplete") finished = true;
      return undefined;
    },
    end: () =>
      finished
        ? undefined
        : new ProviderError("network", "The answer was cut off before it was complete"),
  };
}
