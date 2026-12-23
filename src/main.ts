import { dirname, join } from "node:path";
import { createCliRenderer } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { version } from "../package.json";
import {
  ConfigError,
  defaultConfigPath,
  EXAMPLE_CONFIG,
  loadConfig,
  readApiKey,
} from "./config/index.ts";
import { createConfiguredProvider } from "./connect.ts";
import { createDemoProvider } from "./llm/index.ts";
import { createSessionFactory } from "./session.ts";
import { mountApp, type AppOptions } from "./tui/app.ts";

/** Next to the configuration file. */
const GAMES = join(dirname(defaultConfigPath()), "games");

const USAGE = `Usage: ach [--mock]

  --mock     play against an offline stand-in, with no configuration
  --check    run a headless self-test and exit
  --version  print the version
  --help     show this help

Settings are read from ${defaultConfigPath()}
Games are saved in ${GAMES}`;

/** The self-test does not save its game. */
function mockOptions({ save }: { save: boolean }): AppOptions {
  return {
    title: "Agentic Chess Harness · offline mock",
    newSession: createSessionFactory({
      provider: createDemoProvider(),
      model: "mock",
      maxIllegalAttempts: 3,
      ...(save && { record: { directory: GAMES, version, connection: { name: "mock" } } }),
    }),
  };
}

async function configuredOptions(): Promise<AppOptions | undefined> {
  const config = await loadConfig();
  if (!config) return undefined;
  const provider = createConfiguredProvider(config.provider, readApiKey(config));
  // The name of the key's variable is left out: it says nothing about the game.
  const { apiKeyEnv: _, ...connection } = config.provider;
  const effort = config.reasoningEffort ? ` · ${config.reasoningEffort} effort` : "";
  return {
    title: `Agentic Chess Harness · ${config.model} (${config.provider.name})${effort}`,
    newSession: createSessionFactory({
      provider,
      model: config.model,
      ...(config.reasoningEffort !== undefined && { reasoningEffort: config.reasoningEffort }),
      maxIllegalAttempts: config.maxIllegalAttempts,
      detailedRejections: config.detailedRejections,
      record: { directory: GAMES, version, connection },
    }),
  };
}

/** Plays one move in memory, to prove that a build can draw and play. */
async function check(): Promise<void> {
  const setup = await createTestRenderer({ width: 90, height: 24 });
  mountApp(setup.renderer, mockOptions({ save: false }));
  await setup.mockInput.typeText("e4");
  setup.mockInput.pressEnter();
  await setup.waitForFrame((frame) => frame.includes("Black plays"));
  await setup.dispose();
  console.log("ok");
}

async function main(args: string[]): Promise<number> {
  const unknown = args.find((arg) => !["--mock", "--check", "--version", "--help"].includes(arg));
  if (unknown !== undefined) {
    console.error(`Unknown option: ${unknown}\n\n${USAGE}`);
    return 2;
  }
  if (args.includes("--help")) console.log(USAGE);
  else if (args.includes("--version")) console.log(`agentic-chess-harness ${version}`);
  else if (args.includes("--check")) await check();
  else {
    const options = args.includes("--mock")
      ? mockOptions({ save: true })
      : await configuredOptions();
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
    mountApp(await createCliRenderer({ exitOnCtrlC: true }), options);
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
