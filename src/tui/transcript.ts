import type { Color, PlayedMove, Rejected } from "../core/index.ts";
import { attemptText, queryText } from "./format.ts";
import type { Line } from "./text.ts";

interface Turn {
  color: Color;
  move?: string;
  /** What happened in the turn, in the order it did. */
  lines: Line[];
  /** What the model said, a line each, without its calls. */
  said: Line[];
}

/** Something somebody said, for a conversation without the calls of the models. */
export interface Message {
  /** Who said it, or a warning. */
  header: Line;
  /** What was said, without indentation: the screen indents it, wrapped lines too. */
  body: readonly Line[];
}

/** The game told turn by turn, like the transcript of an agent with tools. */
export interface Transcript {
  /**
   * An accepted move.
   *
   * @param called Whether a model made it, with the `play_move` tool.
   */
  move(color: Color, move: PlayedMove, ply: number, called: boolean): void;
  /** A refused attempt of a model, with what it sent and whether it got the legal moves. */
  rejected(color: Color, rejection: Rejected, input?: string, listed?: boolean): void;
  /** A question of a model about the position, and what it was answered. */
  queried(color: Color, name: string, args: string, result: string): void;
  /** What the user said to the model. */
  said(text: string): void;
  /**
   * What a model said. Blank text is left out.
   *
   * @param reply Whether it answers the user, and so stands apart from any turn.
   * @param closing Whether it belongs to the turn of its last move, though another has begun.
   */
  comment(color: Color, text: string, reply?: boolean, closing?: boolean): void;
  /** Something about the program rather than the game. */
  warn(message: string): void;
  /** Everything so far, oldest first, with a blank line between turns. */
  lines(): readonly Line[];
  /** Only what was said, under the names without their moves, and the warnings. */
  chat(): readonly Message[];
}

/**
 * Creates an empty transcript.
 *
 * @param name How a side is called.
 */
export function createTranscript(name: (color: Color) => string): Transcript {
  const entries: (Turn | Line)[] = [];
  let current: Turn | undefined;
  /** The turn of the last move of each side. */
  const moved: Partial<Record<Color, Turn>> = {};

  /** The turn of `color` that is going on, or a new one. */
  function turnOf(color: Color): Turn {
    if (current?.color !== color) {
      current = { color, lines: [], said: [] };
      entries.push(current);
    }
    return current;
  }

  function header(color: Color, move?: string): Line {
    const who = name(color);
    const tone = who === "You" ? "you" : color;
    return [
      { text: "● ", tone },
      { text: who, tone, bold: true },
      ...(move === undefined ? [] : [{ text: `  ${move}`, bold: true }]),
    ];
  }

  /** Whether `entry` is the header of a message of the user. */
  const headed = (entry: Turn | Line | undefined) =>
    entry !== undefined && !("color" in entry) && entry[1]?.text === "You";

  return {
    move(color, { san }, ply, called) {
      const turn = turnOf(color);
      moved[color] = turn;
      turn.move = `${Math.ceil(ply / 2)}${color === "white" ? "." : "..."} ${san}`;
      if (called) {
        turn.lines.push([
          { text: `  ⎿ play_move(${san}) `, tone: "dim" },
          { text: "✓", tone: "good" },
        ]);
      }
    },
    rejected(color, rejection, input, listed) {
      const { call, reason } = attemptText(rejection, input, listed);
      turnOf(color).lines.push([
        { text: `  ⎿ ${call === undefined ? "" : `${call} `}`, tone: "dim" },
        { text: `✗ ${reason}`, tone: "bad" },
      ]);
    },
    queried(color, name, args, result) {
      const { call, answer, failed } = queryText(name, args, result);
      turnOf(color).lines.push([
        { text: `  ⎿ ${call} → `, tone: "dim" },
        { text: answer, tone: failed ? "bad" : "dim" },
      ]);
    },
    said(text) {
      entries.push([
        { text: "● ", tone: "you" },
        { text: "You", tone: "you", bold: true },
      ]);
      entries.push([{ text: `  ${text}` }]);
      current = undefined;
    },
    comment(color, text, reply = false, closing = false) {
      // Some models pad what they say with line breaks. The game file keeps it as it was sent.
      const said = text.trim();
      if (!said) return;
      const lines = said.split("\n");
      // What comes before and after a reply is not part of it.
      if (reply) current = undefined;
      const turn = (closing && !reply && moved[color]) || turnOf(color);
      if (reply) current = undefined;
      turn.lines.push(...lines.map((line) => [{ text: `  ${line}` }]));
      turn.said.push(...lines.map((line) => [{ text: line }]));
    },
    warn(message) {
      entries.push([{ text: `! ${message}`, tone: "bad" }]);
    },
    lines() {
      return entries.flatMap((entry, index) => [
        // A message of the user stays under its header.
        ...(index > 0 && !headed(entries[index - 1]) ? [[]] : []),
        ...("color" in entry ? [header(entry.color, entry.move), ...entry.lines] : [entry]),
      ]);
    },
    chat() {
      return entries.flatMap((entry, index): Message[] => {
        if ("color" in entry) {
          return entry.said.length ? [{ header: header(entry.color), body: entry.said }] : [];
        }
        // The text of a message of the user goes with its header.
        if (headed(entries[index - 1])) return [];
        const next = headed(entry) ? (entries[index + 1] as Line) : [];
        const body = next.map((span) => ({ ...span, text: span.text.slice(2) }));
        return [{ header: entry, body: body.length ? [body] : [] }];
      });
    },
  };
}
