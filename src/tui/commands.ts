import type { Session } from "./session.ts";

/** What a command acts on. */
export interface CommandContext {
  /** The game on screen. */
  session: Session;
  /** Leaves this game and starts another one. */
  newGame: () => void;
  /** Leaves the program. */
  quit: () => void;
  /** Puts `text` in the clipboard. `what` is how the user is told about it. */
  copy: (text: string, what: string) => void;
}

/** A command that can be typed during a game. */
export interface Command {
  /** What is typed, slash included. */
  name: string;
  /** What it does, for the menu. */
  description: string;
  /** The only kind of game it is for: against a model, or between two. Both when absent. */
  only?: "human" | "models";
  /** Does it. */
  run(context: CommandContext): void;
}

/** In the order the help names them. */
const COMMANDS: readonly Command[] = [
  {
    name: "/pause",
    description: "Stop after this turn",
    only: "models",
    run: ({ session }) => session.match.pause(),
  },
  {
    name: "/resume",
    description: "Go on playing",
    only: "models",
    run: ({ session }) => session.match.resume(),
  },
  { name: "/new", description: "Start another game", run: ({ newGame }) => newGame() },
  {
    name: "/resign",
    description: "Give up this one",
    only: "human",
    run: ({ session }) => session.match.resign("white"),
  },
  {
    name: "/retry",
    description: "Ask the model again",
    run: ({ session }) => session.match.retry(),
  },
  {
    name: "/copy pgn",
    description: "Copy the game as PGN",
    run: ({ session, copy }) => copy(session.pgn(), "PGN"),
  },
  {
    name: "/copy fen",
    description: "Copy the position as FEN",
    run: ({ session, copy }) => copy(session.match.snapshot().game.fen, "FEN"),
  },
  { name: "/quit", description: "Leave ACH", run: ({ quit }) => quit() },
];

function commandsFor(session: Session): readonly Command[] {
  const kind = session.human ? "human" : "models";
  return COMMANDS.filter(({ only }) => only === undefined || only === kind);
}

/** What can be typed during this game. */
export function helpText(session: Session): string {
  const names = commandsFor(session)
    .map(({ name }) => name)
    .join(" ");
  return `${session.human ? "Type a move (e4, Nf3, O-O). " : ""}Commands: ${names}`;
}

/** The command called `name`, if this game takes it. */
export function findCommand(session: Session, name: string): Command | undefined {
  return commandsFor(session).find((command) => command.name === name);
}

/** The commands of this game that start with what was typed, or none if it is not a command. */
export function matchingCommands(session: Session, typed: string): readonly Command[] {
  return typed.startsWith("/")
    ? commandsFor(session).filter((command) => command.name.startsWith(typed))
    : [];
}
