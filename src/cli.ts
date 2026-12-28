/** The command line: what it asks for and how it is explained. */
import { ACCOUNT_COMMANDS, type AccountCommand } from "./account.ts";
import { defaultConfigPath, HUMAN_PLAYER, type Sides } from "./config/index.ts";
import type { Color } from "./core/index.ts";
import { CREDENTIALS, GAMES } from "./paths.ts";

/** What `--help` prints, and follows a command line that is wrong. */
export const USAGE = `Usage: ach [--mock | --white <player>] [--black <player>]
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

/** What a command line asks the program to do. */
export type Action =
  /** A new game with the configuration, with who was named for each side. */
  | { action: "play"; sides: Sides }
  /** A new game against the offline stand-in. */
  | { action: "mock" }
  /** Goes on with the saved game of that id. */
  | { action: "resume"; id: string }
  | { action: "account"; command: AccountCommand }
  | { action: "check" }
  | { action: "help" }
  | { action: "version" }
  /** The command line cannot be followed. `message` says why. */
  | { action: "error"; message: string };

const FLAGS = ["--mock", "--check", "--version", "--help"];

/**
 * Reads the arguments of the program. A wrong one is an error whatever else is asked; among
 * `--help`, `--version` and `--check`, the first of that list wins over the rest and over any game.
 */
export function readArguments(args: readonly string[]): Action {
  const error = (message: string): Action => ({ action: "error", message });
  const command = ACCOUNT_COMMANDS.find((known) => known === args[0]);
  if (command) {
    if (args.length !== 2 || args[1] !== "chatgpt") return error(`Usage: ach ${command} chatgpt`);
    return { action: "account", command };
  }
  const flags = new Set<string>();
  const sides: Partial<Record<Color, string>> = {};
  let resume: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--white" || arg === "--black") {
      const name = args[++index];
      if (name === undefined || name.startsWith("--")) {
        return error(`${arg} needs the name of a player`);
      }
      sides[arg === "--white" ? "white" : "black"] = name;
    } else if (arg === "--resume") {
      resume = args[++index];
      if (resume === undefined || resume.startsWith("--")) {
        return error(`${arg} needs the id of a game`);
      }
    } else if (FLAGS.includes(arg)) flags.add(arg);
    else return error(`Unknown option: ${arg}`);
  }
  const { white, black } = sides;
  const named = (white ?? black) !== undefined;
  if (white === HUMAN_PLAYER && black === HUMAN_PLAYER) return error("Only one side can be human");
  if (flags.has("--mock") && named) return error("--mock does not take players");
  if (resume !== undefined && (flags.has("--mock") || named)) {
    return error("--resume takes the players of the saved game");
  }
  if (flags.has("--help")) return { action: "help" };
  if (flags.has("--version")) return { action: "version" };
  if (flags.has("--check")) return { action: "check" };
  if (resume !== undefined) return { action: "resume", id: resume };
  return flags.has("--mock") ? { action: "mock" } : { action: "play", sides };
}
