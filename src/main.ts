import { dirname, join } from "node:path";
import { createCliRenderer } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { version } from "../package.json";
import { ACCOUNT_COMMANDS, type AccountCommand, runAccountCommand } from "./account.ts";
import { openBrowser } from "./auth/browser.ts";
import { AuthError, createChatGpt, CredentialStore } from "./auth/index.ts";
import {
  ConfigError,
  defaultConfigPath,
  EXAMPLE_CONFIG,
  HUMAN_PLAYER,
  loadConfig,
  type PlayerConfig,
  readApiKey,
} from "./config/index.ts";
import { type Color, opponentOf } from "./core/index.ts";
import { createConfiguredProvider } from "./connect.ts";
import { createDemoProvider } from "./llm/index.ts";
import { createSessionFactory, type ModelSettings } from "./session.ts";
import { mountApp, RENDERER_OPTIONS, type AppOptions } from "./tui/app.ts";

/** Next to the configuration file. */
const GAMES = join(dirname(defaultConfigPath()), "games");

/** Next to the configuration file too. */
const CREDENTIALS = join(dirname(defaultConfigPath()), "auth.json");

const USAGE = `Usage: ach [--mock | --white <player>] [--black <player>]
       ach login | logout | models chatgpt

  login      sign in with ChatGPT in the browser, to use your plan
  logout     end that session
  models     list the models of your account

  --white    who plays white: a player of the configuration, or "human" for you
  --black    who plays black. A side left out is yours, against the model of
             [defaults] unless you name a player. With two players, you watch
  --mock     play against an offline stand-in, with no configuration
  --check    run a headless self-test and exit
  --version  print the version
  --help     show this help

Settings are read from ${defaultConfigPath()}
Games are saved in ${GAMES}
The ChatGPT sign-in is kept in ${CREDENTIALS}`;

/** The self-test does not save its game. */
function mockOptions({ save }: { save: boolean }): AppOptions {
  return {
    title: "Agentic Chess Harness · offline mock",
    newSession: createSessionFactory({
      models: {
        black: { provider: createDemoProvider(), model: "mock", connection: { name: "mock" } },
      },
      maxIllegalAttempts: 3,
      ...(save && { record: { directory: GAMES, version } }),
    }),
  };
}

const chatGpt = () => createChatGpt({ store: new CredentialStore(CREDENTIALS) });

async function modelSettings(
  player: Omit<PlayerConfig, "name"> & { name?: string },
): Promise<ModelSettings> {
  const { name, provider, model, reasoningEffort, goal, legalMovesOnRejection } = player;
  // The name of the key's variable is left out: it says nothing about the game.
  const { apiKeyEnv: _, ...connection } = provider;
  let accessToken: (() => Promise<string>) | undefined;
  if (provider.type === "openai") {
    const account = chatGpt();
    accessToken = () => account.accessToken();
    // Said now, not on the first move.
    await accessToken();
  }
  return {
    ...(name !== undefined && { name }),
    provider: createConfiguredProvider(provider, readApiKey(player), accessToken),
    model,
    ...(reasoningEffort !== undefined && { reasoningEffort }),
    legalMovesOnRejection,
    ...(goal !== undefined && { goal }),
    connection,
  };
}

async function configuredOptions(
  sides: Partial<Record<Color, string>>,
): Promise<AppOptions | undefined> {
  const config = await loadConfig(defaultConfigPath(), sides);
  if (!config) return undefined;
  let title: string;
  let models: Partial<Record<Color, ModelSettings>>;
  if (config.match) {
    title = `${config.match.white.name} (white) vs ${config.match.black.name} (black)`;
    models = {
      white: await modelSettings(config.match.white),
      black: await modelSettings(config.match.black),
    };
  } else {
    const { name, model, provider, reasoningEffort, userColor = "white" } = config;
    const who = name === undefined ? "" : `${name} · `;
    const side = userColor === "black" ? " · you play black" : "";
    title = `${who}${model} (${provider.name}) · ${reasoningEffort ?? "default"} effort${side}`;
    models = { [opponentOf(userColor)]: await modelSettings(config) };
  }
  return {
    title: `Agentic Chess Harness · ${title}`,
    newSession: createSessionFactory({
      models,
      maxIllegalAttempts: config.maxIllegalAttempts,
      maxMoves: config.maxMoves,
      detailedRejections: config.detailedRejections,
      record: { directory: GAMES, version },
    }),
  };
}

/** Plays one move in memory, to prove that a build can draw and play. */
async function check(): Promise<void> {
  const setup = await createTestRenderer({ width: 90, height: 24 });
  mountApp(setup.renderer, mockOptions({ save: false }));
  await setup.mockInput.typeText("e4");
  setup.mockInput.pressEnter();
  await setup.waitForFrame((frame) => frame.includes("1... "));
  await setup.dispose();
  console.log("ok");
}

/** The command line. Returns what is wrong with it as a string. */
function readArguments(args: string[]) {
  const command = ACCOUNT_COMMANDS.find((known) => known === args[0]);
  if (command) {
    if (args.length !== 2 || args[1] !== "chatgpt") return `Usage: ach ${command} chatgpt`;
    return { flags: new Set<string>(), players: {}, command };
  }
  const flags = new Set<string>();
  const players: Partial<Record<Color, string>> = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--white" || arg === "--black") {
      const name = args[++index];
      if (name === undefined || name.startsWith("--")) return `${arg} needs the name of a player`;
      players[arg === "--white" ? "white" : "black"] = name;
    } else if (["--mock", "--check", "--version", "--help"].includes(arg)) flags.add(arg);
    else return `Unknown option: ${arg}`;
  }
  const { white, black } = players;
  if (white === HUMAN_PLAYER && black === HUMAN_PLAYER) return "Only one side can be human";
  if (flags.has("--mock") && (white ?? black) !== undefined) return "--mock does not take players";
  return { flags, players };
}

async function main(args: string[]): Promise<number> {
  const read = readArguments(args);
  if (typeof read === "string") {
    console.error(`${read}\n\n${USAGE}`);
    return 2;
  }
  const { flags, players } = read;
  const command: AccountCommand | undefined = "command" in read ? read.command : undefined;
  if (command) {
    const account = chatGpt();
    return runAccountCommand(command, account, { print: console.log, open: openBrowser });
  }
  if (flags.has("--help")) console.log(USAGE);
  else if (flags.has("--version")) console.log(`agentic-chess-harness ${version}`);
  else if (flags.has("--check")) await check();
  else {
    const options = flags.has("--mock")
      ? mockOptions({ save: true })
      : await configuredOptions(players);
    if (!options) {
      console.error(
        `No configuration found. Create ${defaultConfigPath()}, for example:\n\n${EXAMPLE_CONFIG}\nOr try the game with: ach --mock`,
      );
      return 1;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      console.error("ach needs an interactive terminal");
      return 1;
    }
    mountApp(await createCliRenderer(RENDERER_OPTIONS), options);
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof ConfigError || error instanceof AuthError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
