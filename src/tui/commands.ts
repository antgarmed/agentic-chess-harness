import { isMoveNotation, opponentOf } from "../core/index.ts";
import type { Session } from "./session.ts";

/** What a command acts on. */
export interface CommandContext {
  /** The game on screen. */
  session: Session;
  /** Tells the user something in the status. */
  explain: (message: string) => void;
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
  /** Only for an opponent that can be written to. */
  talk?: true;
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
    run: ({ session }) => {
      if (session.human) session.match.resign(session.human.color);
    },
  },
  {
    name: "/say",
    description: "Write to the model",
    only: "human",
    talk: true,
    // With its text, the view sends it before it gets here.
    run: ({ explain }) => explain("Type /say followed by your message."),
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

/** Whether the user has an opponent to write to: an engine cannot be. */
export function canTalk({ human, engines }: Session): boolean {
  return human !== undefined && engines?.[opponentOf(human.color)] === undefined;
}

function commandsFor(session: Session): readonly Command[] {
  const kind = session.human ? "human" : "models";
  const talks = canTalk(session);
  return COMMANDS.filter(
    ({ only, talk }) => (only === undefined || only === kind) && (!talk || talks),
  );
}

/** What a line typed against a model is. */
export type Typed = { type: "command" } | { type: "move" } | { type: "message"; text: string };

/**
 * Tells a move from a message by how it is written, not by whether it is legal, so an illegal move
 * is never sent to the model. A single word with a digit is taken as a mistyped move.
 */
export function readTyped(typed: string): Typed {
  const said = /^\/say\s+(.+)$/.exec(typed)?.[1];
  if (said !== undefined) return { type: "message", text: said };
  if (typed.startsWith("/")) return { type: "command" };
  if (isMoveNotation(typed) || /^\S*\d\S*$/.test(typed)) return { type: "move" };
  return { type: "message", text: typed };
}

/** What can be typed during this game. */
export function helpText(session: Session): string {
  const names = commandsFor(session)
    .map(({ name }) => name)
    .join(" ");
  const what = canTalk(session) ? " or a message" : "";
  return `${session.human ? `Type a move (e4, Nf3, O-O)${what}. ` : ""}Commands: ${names}`;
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
