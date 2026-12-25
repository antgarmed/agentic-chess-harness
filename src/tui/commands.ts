import type { Session } from "./session.ts";

/** What a command acts on. */
export interface CommandContext {
  /** The game on screen. */
  session: Session;
  /** Leaves this game and starts another one. */
  newGame: () => void;
  /** Leaves the program. */
  quit: () => void;
}

interface Command {
  name: string;
  /** The only kind of game it is for: against a model, or between two. Both when absent. */
  only?: "human" | "models";
  run(context: CommandContext): void;
}

/** In the order the help names them. */
const COMMANDS: readonly Command[] = [
  { name: "/pause", only: "models", run: ({ session }) => session.match.pause() },
  { name: "/resume", only: "models", run: ({ session }) => session.match.resume() },
  { name: "/new", run: ({ newGame }) => newGame() },
  { name: "/resign", only: "human", run: ({ session }) => session.match.resign("white") },
  { name: "/retry", run: ({ session }) => session.match.retry() },
  { name: "/quit", run: ({ quit }) => quit() },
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
