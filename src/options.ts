/** What the interface is opened with, for each way of starting a game. */
import { version } from "../package.json";
import {
  loadConfig,
  loadEngine,
  loadProvider,
  type SideConfig,
  type Sides,
} from "./config/index.ts";
import type { Color } from "./core/index.ts";
import { type Credentials, engineSettings, modelSettings } from "./connect.ts";
import { createDemoProvider } from "./llm/index.ts";
import type { SavedGame } from "./record/index.ts";
import { isMock, savedEngine, savedPlayer } from "./resume.ts";
import { createSessionFactory, type EngineSettings, type ModelSettings } from "./session.ts";
import type { AppOptions } from "./tui/app.ts";
import { describeLimit } from "./uci/index.ts";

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

/** What the title says of an engine. */
export interface TitleEngine {
  /** Name of the player. */
  name: string;
  /** What the engine calls itself, if it does. */
  engine?: string;
  /** How far it searches, in words. */
  limit: string;
}

/**
 * The title of a game. Between two players it says who has each side; against the user, which model
 * or engine it is and how it is set up.
 */
export function gameTitle(
  models: Readonly<Partial<Record<Color, TitleModel | TitleEngine>>>,
): string {
  const { white, black } = models;
  let title = "";
  if (white && black) {
    const called = (player: TitleModel | TitleEngine) =>
      "limit" in player ? player.name : (player.name ?? player.model);
    title = `${called(white)} (white) vs ${called(black)} (black)`;
  } else {
    const rival = white ?? black;
    if (rival && "limit" in rival) {
      const engine = rival.engine === undefined ? "" : ` · ${rival.engine}`;
      const side = white ? " · you play black" : "";
      title = `${rival.name}${engine} · ${rival.limit}${side}`;
    } else if (rival) {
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
 * @throws `UciError` when an engine cannot be started or does not take one of its options.
 * @throws `AuthError` when a model needs the ChatGPT sign-in and there is none that works.
 */
export async function configuredOptions(
  sides: Sides,
  { configPath, games, credentials }: Environment,
): Promise<AppOptions | undefined> {
  const config = await loadConfig(configPath, sides);
  if (!config) return undefined;
  const { models, engines, titled, close } = await connectSides(config.players, credentials);
  return {
    title: gameTitle(titled),
    close,
    newSession: createSessionFactory({
      models,
      engines,
      maxIllegalAttempts: config.maxIllegalAttempts,
      maxMoves: config.maxMoves,
      maxToolQueries: config.maxToolQueries,
      detailedRejections: config.detailedRejections,
      record: { directory: games, version },
    }),
  };
}

/**
 * Connects the models and starts the engines of a game. If one of them fails, the engines already
 * started are closed.
 */
async function connectSides(
  players: Readonly<Partial<Record<Color, SideConfig>>>,
  credentials: Credentials,
) {
  const models: Partial<Record<Color, ModelSettings>> = {};
  const engines: Partial<Record<Color, EngineSettings>> = {};
  const titled: Partial<Record<Color, TitleModel | TitleEngine>> = {};
  const close = () => Object.values(engines).forEach(({ engine }) => engine.close());
  try {
    for (const color of ["white", "black"] as const) {
      const player = players[color];
      if (!player) continue;
      if (player.type === "uci") {
        const started = await engineSettings(player);
        engines[color] = started;
        titled[color] = {
          name: player.name,
          ...(started.engine.name !== undefined && { engine: started.engine.name }),
          limit: describeLimit(player.limit),
        };
      } else {
        models[color] = await modelSettings(player, credentials);
        titled[color] = { ...player, provider: player.provider.name };
      }
    }
  } catch (error) {
    close();
    throw error;
  }
  return { models, engines, titled, close };
}

/**
 * What it takes to go on with a saved game, with the settings it was played with.
 *
 * @throws {@link ConfigError} When the configuration no longer has a provider or an engine the game
 *   used.
 * @throws `UciError` when an engine cannot be started.
 * @throws `AuthError` when a model needs the ChatGPT sign-in and there is none that works.
 */
export async function resumedOptions(
  saved: SavedGame,
  { configPath, games, credentials }: Environment,
): Promise<AppOptions> {
  const { white, black, maxMoves } = saved.header;
  const players: Partial<Record<Color, SideConfig>> = {};
  const mocks: Partial<Record<Color, ModelSettings>> = {};
  const titledMocks: Partial<Record<Color, TitleModel>> = {};
  let maxIllegalAttempts = 3;
  let detailedRejections = true;
  let maxToolQueries: number | undefined;
  for (const [color, entry] of [
    ["white", white],
    ["black", black],
  ] as const) {
    if (entry.type === "uci") {
      players[color] = await savedEngine(entry, (name) => loadEngine(configPath, name));
    }
    if (entry.type !== "llm") continue;
    ({ maxIllegalAttempts } = entry);
    detailedRejections = entry.detailedRejections ?? false;
    maxToolQueries = entry.maxToolQueries ?? maxToolQueries;
    if (isMock(entry)) {
      mocks[color] = {
        provider: createDemoProvider(),
        model: "mock",
        connection: { name: "mock" },
      };
      titledMocks[color] = { ...entry, provider: "mock" };
    } else {
      players[color] = await savedPlayer(entry, (name) => loadProvider(configPath, name));
    }
  }
  const { models, engines, titled, close } = await connectSides(players, credentials);
  return {
    title: gameTitle({ ...titledMocks, ...titled }),
    close,
    newSession: createSessionFactory({
      models: { ...mocks, ...models },
      engines,
      maxIllegalAttempts,
      ...(maxMoves !== undefined && { maxMoves }),
      detailedRejections,
      ...(maxToolQueries !== undefined && { maxToolQueries }),
      record: { directory: games, version },
      resume: saved,
    }),
  };
}
