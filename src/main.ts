import { createCliRenderer } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { version } from "../package.json";
import { runAccountCommand } from "./account.ts";
import { openBrowser } from "./auth/browser.ts";
import { AuthError, createChatGpt, CredentialStore } from "./auth/index.ts";
import { readArguments, USAGE } from "./cli.ts";
import { ConfigError, defaultConfigPath, EXAMPLE_CONFIG } from "./config/index.ts";
import { configuredOptions, type Environment, mockOptions, resumedOptions } from "./options.ts";
import { CREDENTIALS, GAMES } from "./paths.ts";
import { openSavedGame, ResumeError } from "./record/index.ts";
import { mountApp, RENDERER_OPTIONS } from "./tui/app.ts";
import type { Session } from "./tui/session.ts";
import { UciError } from "./uci/index.ts";

const chatGpt = () => createChatGpt({ store: new CredentialStore(CREDENTIALS) });

const environment: Environment = {
  configPath: defaultConfigPath(),
  games: GAMES,
  credentials: { chatGpt },
};

/** Says how to go on with the game that is left, if it can be. */
function sayHowToResume(session: Session): void {
  const id = session.resumeId?.();
  // Printed on exit, once the terminal shows its normal screen again.
  if (id) process.once("exit", () => console.log(`Resume this game with:\nach --resume ${id}`));
}

/** Plays one move in memory, to prove that a build can draw and play. */
async function check(): Promise<void> {
  const setup = await createTestRenderer({ width: 90, height: 24 });
  mountApp(setup.renderer, mockOptions());
  await setup.mockInput.typeText("e4");
  setup.mockInput.pressEnter();
  await setup.waitForFrame((frame) => frame.includes("1... "));
  await setup.dispose();
  console.log("ok");
}

async function main(args: string[]): Promise<number> {
  const asked = readArguments(args);
  switch (asked.action) {
    case "error":
      console.error(`${asked.message}\n\n${USAGE}`);
      return 2;
    case "account": {
      const terminal = { print: console.log, open: openBrowser };
      return runAccountCommand(asked.command, chatGpt(), terminal);
    }
    case "help":
      console.log(USAGE);
      return 0;
    case "version":
      console.log(`agentic-chess-harness ${version}`);
      return 0;
    case "check":
      await check();
      return 0;
  }
  const options =
    asked.action === "resume"
      ? await resumedOptions(openSavedGame(GAMES, asked.id), environment)
      : asked.action === "mock"
        ? mockOptions({ games: GAMES })
        : await configuredOptions(asked.sides, environment);
  if (!options) {
    console.error(
      `No configuration found. Create ${defaultConfigPath()}, for example:\n\n${EXAMPLE_CONFIG}\nOr try the game with: ach --mock`,
    );
    return 1;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error("ach needs an interactive terminal");
    // A running engine would keep the program from ending.
    options.close?.();
    return 1;
  }
  mountApp(await createCliRenderer(RENDERER_OPTIONS), { ...options, onLeave: sayHowToResume });
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!(
    error instanceof ConfigError ||
    error instanceof AuthError ||
    error instanceof ResumeError ||
    error instanceof UciError
  )) {
    throw error;
  }
  console.error(error.message);
  process.exitCode = 1;
}
