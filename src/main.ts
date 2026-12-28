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
  loadProvider,
  type PlayerConfig,
  readApiKey,
} from "./config/index.ts";
import { type Color, opponentOf } from "./core/index.ts";
import { createConfiguredProvider } from "./connect.ts";
import { createDemoProvider } from "./llm/index.ts";
import { openSavedGame, ResumeError, type SavedGame } from "./record/index.ts";
import { isMock, savedPlayer } from "./resume.ts";
import { createSessionFactory, type ModelSettings } from "./session.ts";
import { mountApp, RENDERER_OPTIONS, type AppOptions } from "./tui/app.ts";
import type { Session } from "./tui/session.ts";

/** Next to the configuration file. */
const GAMES = join(dirname(defaultConfigPath()), "games");

/** Next to the configuration file too. */
const CREDENTIALS = join(dirname(defaultConfigPath()), "auth.json");

const USAGE = `Usage: ach [--mock | --white <player>] [--black <player>]
       ach --resume <id>
       ach login | logout | models chatgpt

  login      sign in with ChatGPT in the browser, to use your plan
  logout     end that session
  models     list the models of your account

  --white    who plays white: a player of the configuration, or "human" for you
  --black    who plays black. A side left out is yours, against the model of
             [defaults] unless you name a player. With two players, you watch
  --resume   go on with a saved game, by the name of its file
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
  const { name, provider, model, reasoningEffort, goal, customGoal } = player;
  const { legalMovesOnRejection } = player;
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
    ...(customGoal !== undefined && { customGoal }),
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

/** What it takes to go on with a saved game, with the settings it was played with. */
async function resumedOptions(saved: SavedGame): Promise<AppOptions> {
  const { white, black, maxMoves } = saved.header;
  const models: Partial<Record<Color, ModelSettings>> = {};
  let maxIllegalAttempts = 3;
  let detailedRejections = true;
  const names: Partial<Record<Color, string>> = {};
  for (const [color, entry] of [
    ["white", white],
    ["black", black],
  ] as const) {
    if (entry.type !== "llm") continue;
    ({ maxIllegalAttempts } = entry);
    detailedRejections = entry.detailedRejections ?? false;
    names[color] = entry.name ?? entry.model;
    models[color] = isMock(entry)
      ? { provider: createDemoProvider(), model: "mock", connection: { name: "mock" } }
      : await modelSettings(
          await savedPlayer(entry, (name) => loadProvider(defaultConfigPath(), name)),
        );
  }
  let title = `${names.white ?? ""} (white) vs ${names.black ?? ""} (black)`;
  const [rival, other] = [white, black].filter((entry) => entry.type === "llm");
  if (rival && !other) {
    const who = rival.name === undefined ? "" : `${rival.name} · `;
    const side = white.type === "llm" ? " · you play black" : "";
    const provider = String(rival.provider?.["name"]);
    title = `${who}${rival.model} (${provider}) · ${rival.reasoningEffort ?? "default"} effort${side}`;
  }
  return {
    title: `Agentic Chess Harness · ${title}`,
    newSession: createSessionFactory({
      models,
      maxIllegalAttempts,
      ...(maxMoves !== undefined && { maxMoves }),
      detailedRejections,
      record: { directory: GAMES, version },
      resume: saved,
    }),
  };
}

/** Says how to go on with the game that is left, if it can be. */
function sayHowToResume(session: Session): void {
  const id = session.resumeId?.();
  // Printed on exit, once the terminal shows its normal screen again.
  if (id) process.once("exit", () => console.log(`Resume this game with:\nach --resume ${id}`));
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
  let resume: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--white" || arg === "--black") {
      const name = args[++index];
      if (name === undefined || name.startsWith("--")) return `${arg} needs the name of a player`;
      players[arg === "--white" ? "white" : "black"] = name;
    } else if (arg === "--resume") {
      resume = args[++index];
      if (resume === undefined || resume.startsWith("--")) return `${arg} needs the id of a game`;
    } else if (["--mock", "--check", "--version", "--help"].includes(arg)) flags.add(arg);
    else return `Unknown option: ${arg}`;
  }
  const { white, black } = players;
  if (white === HUMAN_PLAYER && black === HUMAN_PLAYER) return "Only one side can be human";
  if (flags.has("--mock") && (white ?? black) !== undefined) return "--mock does not take players";
  if (resume !== undefined && (flags.has("--mock") || (white ?? black) !== undefined)) {
    return "--resume takes the players of the saved game";
  }
  return { flags, players, ...(resume !== undefined && { resume }) };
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
    const resume = "resume" in read ? read.resume : undefined;
    const options =
      resume !== undefined
        ? await resumedOptions(openSavedGame(GAMES, resume))
        : flags.has("--mock")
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
    mountApp(await createCliRenderer(RENDERER_OPTIONS), { ...options, onLeave: sayHowToResume });
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!(
    error instanceof ConfigError ||
    error instanceof AuthError ||
    error instanceof ResumeError
  )) {
    throw error;
  }
  console.error(error.message);
  process.exitCode = 1;
}
