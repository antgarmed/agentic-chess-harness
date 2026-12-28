import { AuthError } from "./auth/index.ts";
import {
  type EngineConfig,
  type PlayerConfig,
  type ProviderConfig,
  readApiKey,
} from "./config/index.ts";
import {
  createChatGptProvider,
  createGoogleProvider,
  createOpenAiCompatibleProvider,
  type ModelProvider,
  ProviderError,
} from "./llm/index.ts";
import type { EngineSettings, ModelSettings } from "./session.ts";
import { startUciEngine } from "./uci/index.ts";

/** Where the secrets of a connection come from. */
export interface Credentials {
  /** Holds the variables that `api_key_env` names. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Opens the ChatGPT sign-in, only asked for by a provider of type `openai`. */
  chatGpt(): { accessToken(): Promise<string> };
}

/**
 * Connects the model of a player.
 *
 * @throws {@link ConfigError} When the variable of the API key is not set.
 * @throws `AuthError` when the provider needs the ChatGPT sign-in and there is none that works.
 */
export async function modelSettings(
  player: PlayerConfig,
  credentials: Credentials,
): Promise<ModelSettings> {
  const { name, provider, model, reasoningEffort, goal, customGoal } = player;
  let accessToken: (() => Promise<string>) | undefined;
  if (provider.type === "openai") {
    const account = credentials.chatGpt();
    accessToken = () => account.accessToken();
    // Said now, not on the first move.
    await accessToken();
  }
  return {
    ...(name !== undefined && { name }),
    provider: createConfiguredProvider(provider, readApiKey(player, credentials.env), accessToken),
    model,
    ...(reasoningEffort !== undefined && { reasoningEffort }),
    legalMovesOnRejection: player.legalMovesOnRejection,
    ...(goal !== undefined && { goal }),
    ...(customGoal !== undefined && { customGoal }),
    ...(player.tools !== undefined && { tools: player.tools }),
    connection: savedConnection(provider),
  };
}

/**
 * Starts the engine of a player, which runs until it is closed.
 *
 * @throws `UciError` when it cannot be started or does not take one of its options.
 */
export async function engineSettings(config: EngineConfig): Promise<EngineSettings> {
  const { name, limit } = config;
  return { name, limit, engine: await startUciEngine(config) };
}

/**
 * What a saved game keeps of a connection. A setting is saved only if it is listed here, so a new
 * one stays out of the game files until someone adds it. The name of the key's variable is not: it
 * says nothing about the game.
 */
function savedConnection(config: ProviderConfig): Record<string, unknown> {
  const { name, type, timeoutMs, preserveReasoning } = config;
  return {
    name,
    type,
    timeoutMs,
    preserveReasoning,
    ...(config.type === "openai" && { auth: config.auth }),
    ...(config.type !== "openai" && config.baseUrl !== undefined && { baseUrl: config.baseUrl }),
  };
}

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
