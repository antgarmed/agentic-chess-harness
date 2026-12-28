import { AuthError } from "./auth/index.ts";
import type { ProviderConfig } from "./config/index.ts";
import {
  createChatGptProvider,
  createGoogleProvider,
  createOpenAiCompatibleProvider,
  type ModelProvider,
  ProviderError,
} from "./llm/index.ts";

/**
 * Creates the provider that a configuration describes.
 *
 * @param apiKey - What `api_key_env` pointed to. A Google provider cannot work without it.
 * @param accessToken - Gives the ChatGPT sign-in. A provider of type `openai` cannot work without
 *   it.
 */
export function createConfiguredProvider(
  config: ProviderConfig,
  apiKey: string | undefined,
  accessToken?: () => Promise<string>,
): ModelProvider {
  const { timeoutMs, preserveReasoning } = config;
  if (config.type === "openai") {
    if (!accessToken) throw new Error("An OpenAI provider needs the ChatGPT sign-in");
    return createChatGptProvider({
      accessToken: asProvider(accessToken),
      timeoutMs,
      preserveReasoning,
    });
  }
  if (config.type === "google") {
    // The configuration requires `api_key_env`, so only a caller's mistake gets here without one.
    if (apiKey === undefined) throw new Error("A Google provider needs an API key");
    return createGoogleProvider({
      apiKey,
      timeoutMs,
      preserveReasoning,
      ...(config.baseUrl !== undefined && { baseUrl: config.baseUrl }),
    });
  }
  return createOpenAiCompatibleProvider({
    baseUrl: config.baseUrl,
    timeoutMs,
    preserveReasoning,
    ...(apiKey !== undefined && { apiKey }),
  });
}

/** Says what a failure of the sign-in means for a request, so that a passing one is retried. */
function asProvider(accessToken: () => Promise<string>): () => Promise<string> {
  return async () => {
    try {
      return await accessToken();
    } catch (error) {
      if (!(error instanceof AuthError)) throw error;
      throw new ProviderError(error.transient ? "network" : "auth", error.message);
    }
  };
}
