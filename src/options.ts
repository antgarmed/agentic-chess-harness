/** What the interface is opened with, for each way of starting a game. */
import { version } from "../package.json";
import { loadConfig, loadProvider, type Sides } from "./config/index.ts";
import type { Color } from "./core/index.ts";
import { type Credentials, modelSettings } from "./connect.ts";
import { createDemoProvider } from "./llm/index.ts";
import type { SavedGame } from "./record/index.ts";
import { isMock, savedPlayer } from "./resume.ts";
import { createSessionFactory, type ModelSettings } from "./session.ts";
import type { AppOptions } from "./tui/app.ts";

/** Where the games of a run come from and go to. */
export interface Environment {
  /** The configuration file. */
  configPath: string;
  /** Folder of the saved games. */
  games: string;
  credentials: Credentials;
}

/** What the title says of a model. */
export interface TitleModel {
  /** Name of the player, if it has one. */
  name?: string;
  model: string;
  reasoningEffort?: string;
  /** Name of its provider in the configuration. */
  provider: string;
}

/**
 * The title of a game. Between two models it says who has each side; against the user, which model
 * it is, where it runs and how much it reasons.
 */
export function gameTitle(models: Readonly<Partial<Record<Color, TitleModel>>>): string {
  const { white, black } = models;
  let title = "";
  if (white && black) {
    title = `${white.name ?? white.model} (white) vs ${black.name ?? black.model} (black)`;
  } else {
    const rival = white ?? black;
    if (rival) {
      const who = rival.name === undefined ? "" : `${rival.name} · `;
      const side = white ? " · you play black" : "";
      const effort = rival.reasoningEffort ?? "default";
      title = `${who}${rival.model} (${rival.provider}) · ${effort} effort${side}`;
    }
  }
  return `Agentic Chess Harness · ${title}`;
}

/** A game against the offline stand-in. The self-test does not save its game. */
export function mockOptions({ games }: { games?: string } = {}): AppOptions {
  return {
    title: "Agentic Chess Harness · offline mock",
    newSession: createSessionFactory({
      models: {
        black: { provider: createDemoProvider(), model: "mock", connection: { name: "mock" } },
      },
      maxIllegalAttempts: 3,
      ...(games !== undefined && { record: { directory: games, version } }),
    }),
  };
}

/**
 * New games with the configuration file.
 *
 * @param sides - Who was asked for each side, as `parseConfig` takes it.
 * @returns `undefined` when there is no configuration file.
 * @throws {@link ConfigError} When the file or a key it names cannot be used.
 * @throws `AuthError` when a model needs the ChatGPT sign-in and there is none that works.
 */
export async function configuredOptions(
  sides: Sides,
  { configPath, games, credentials }: Environment,
): Promise<AppOptions | undefined> {
  const config = await loadConfig(configPath, sides);
  if (!config) return undefined;
  const { white, black } = config.players;
  const models: Partial<Record<Color, ModelSettings>> = {
    ...(white && { white: await modelSettings(white, credentials) }),
    ...(black && { black: await modelSettings(black, credentials) }),
  };
  return {
    title: gameTitle({
      ...(white && { white: { ...white, provider: white.provider.name } }),
      ...(black && { black: { ...black, provider: black.provider.name } }),
    }),
    newSession: createSessionFactory({
      models,
      maxIllegalAttempts: config.maxIllegalAttempts,
      maxMoves: config.maxMoves,
      maxToolQueries: config.maxToolQueries,
      detailedRejections: config.detailedRejections,
      record: { directory: games, version },
    }),
  };
}

/**
 * What it takes to go on with a saved game, with the settings it was played with.
 *
 * @throws {@link ConfigError} When the configuration no longer has a provider the game used.
 * @throws `AuthError` when a model needs the ChatGPT sign-in and there is none that works.
 */
export async function resumedOptions(
  saved: SavedGame,
  { configPath, games, credentials }: Environment,
): Promise<AppOptions> {
  const { white, black, maxMoves } = saved.header;
  const models: Partial<Record<Color, ModelSettings>> = {};
  const titled: Partial<Record<Color, TitleModel>> = {};
  let maxIllegalAttempts = 3;
  let detailedRejections = true;
  let maxToolQueries: number | undefined;
  for (const [color, entry] of [
    ["white", white],
    ["black", black],
  ] as const) {
    if (entry.type !== "llm") continue;
    ({ maxIllegalAttempts } = entry);
    detailedRejections = entry.detailedRejections ?? false;
    maxToolQueries = entry.maxToolQueries ?? maxToolQueries;
    titled[color] = { ...entry, provider: String(entry.provider?.["name"]) };
    models[color] = isMock(entry)
      ? { provider: createDemoProvider(), model: "mock", connection: { name: "mock" } }
      : await modelSettings(
          await savedPlayer(entry, (name) => loadProvider(configPath, name)),
          credentials,
        );
  }
  return {
    title: gameTitle(titled),
    newSession: createSessionFactory({
      models,
      maxIllegalAttempts,
      ...(maxMoves !== undefined && { maxMoves }),
      detailedRejections,
      ...(maxToolQueries !== undefined && { maxToolQueries }),
      record: { directory: games, version },
      resume: saved,
    }),
  };
}
