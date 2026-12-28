import {
  ConfigError,
  type EngineConfig,
  type PlayerConfig,
  type ProviderConfig,
} from "./config/index.ts";
import type { PlayerEntry } from "./record/index.ts";

/** A model of a saved game. */
type SavedModel = Extract<PlayerEntry, { type: "llm" }>;

/** An engine of a saved game. */
type SavedEngine = Extract<PlayerEntry, { type: "uci" }>;

/**
 * How an engine of a saved game is set up to go on with it. Its limit and options come from the
 * game. What program to run comes from the configuration of now, never from the file, so that an
 * edited file cannot run anything else; so do the options that take text, which are not saved.
 *
 * @param load - Gives the engine of the configuration with that name.
 * @throws {@link ConfigError} When the configuration no longer has that engine.
 */
export async function savedEngine(
  entry: SavedEngine,
  load: (name: string) => Promise<EngineConfig>,
): Promise<EngineConfig> {
  const engine = await load(entry.name);
  const text = Object.entries(engine.options).filter(([, value]) => typeof value === "string");
  return {
    ...engine,
    limit: entry.limit,
    options: { ...Object.fromEntries(text), ...entry.options },
  };
}

/** Whether a saved player is the offline stand-in of `--mock`, which needs no configuration. */
export function isMock({ model, provider }: SavedModel): boolean {
  return model === "mock" && provider?.["name"] === "mock" && provider["type"] === undefined;
}

/**
 * How a model of a saved game is set up to go on with it. What it was asked to do comes from the
 * game. Where to reach it and with which key comes from the configuration of now, never from the
 * file, so that an edited file cannot send a key anywhere else.
 *
 * @param load - Gives the provider of the configuration with that name.
 * @throws {@link ConfigError} When the configuration no longer has that provider as it was.
 */
export async function savedPlayer(
  entry: SavedModel,
  load: (name: string) => Promise<ProviderConfig>,
): Promise<PlayerConfig> {
  const { name, type, preserveReasoning } = entry.provider ?? {};
  if (typeof name !== "string")
    throw new ConfigError("The game does not say which provider it used");
  const provider = await load(name);
  if (provider.type !== type) {
    throw new ConfigError(
      `[providers.${name}] is now of type "${provider.type}", not "${String(type)}" as in the game`,
    );
  }
  const retention = (["turn", "game", "off"] as const).find((known) => known === preserveReasoning);
  return {
    ...(entry.name !== undefined && { name: entry.name }),
    provider: { ...provider, ...(retention && { preserveReasoning: retention }) },
    model: entry.model,
    ...(entry.reasoningEffort !== undefined && { reasoningEffort: entry.reasoningEffort }),
    ...(entry.goal !== undefined && { goal: entry.goal }),
    ...(entry.customGoal !== undefined && { customGoal: entry.customGoal }),
    legalMovesOnRejection: entry.legalMovesOnRejection ?? false,
    ...(entry.tools !== undefined && { tools: entry.tools }),
  };
}
