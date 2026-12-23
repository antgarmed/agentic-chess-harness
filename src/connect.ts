import type { ProviderConfig } from "./config/index.ts";
import {
  createGoogleProvider,
  createOpenAiCompatibleProvider,
  type ModelProvider,
} from "./llm/index.ts";

/**
 * Creates the provider that a configuration describes.
 *
 * @param apiKey - What `api_key_env` pointed to. A Google provider cannot work without it.
 */
export function createConfiguredProvider(
  config: ProviderConfig,
  apiKey: string | undefined,
): ModelProvider {
  const { timeoutMs, preserveReasoning, reasoningEffort } = config;
  const reasoning = {
    preserveReasoning,
    ...(reasoningEffort !== undefined && { reasoningEffort }),
  };
  if (config.type === "google") {
    // The configuration requires `api_key_env`, so only a caller's mistake gets here without one.
    if (apiKey === undefined) throw new Error("A Google provider needs an API key");
    return createGoogleProvider({
      apiKey,
      timeoutMs,
      ...reasoning,
      ...(config.baseUrl !== undefined && { baseUrl: config.baseUrl }),
    });
  }
  return createOpenAiCompatibleProvider({
    baseUrl: config.baseUrl,
    timeoutMs,
    ...reasoning,
    ...(apiKey !== undefined && { apiKey }),
  });
}
