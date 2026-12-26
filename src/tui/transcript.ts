import type { Color, PlayedMove, Rejected } from "../core/index.ts";
import { attemptText } from "./format.ts";
import type { Line } from "./text.ts";

interface Turn {
  color: Color;
  move?: string;
  /** What happened in the turn, in the order it did. */
  lines: Line[];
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
  /** What the user said to the model. */
  said(text: string): void;
  /** What a model said. Blank text is left out. */
  comment(color: Color, text: string): void;
  /** Something about the program rather than the game. */
  warn(message: string): void;
  /** Everything so far, oldest first, with a blank line between turns. */
  lines(): readonly Line[];
}

/**
 * Creates an empty transcript.
 *
 * @param name How a side is called.
 */
export function createTranscript(name: (color: Color) => string): Transcript {
  const entries: (Turn | Line)[] = [];
  let current: Turn | undefined;

  /** The turn of `color` that is going on, or a new one. */
  function turnOf(color: Color): Turn {
    if (current?.color !== color) {
      current = { color, lines: [] };
      entries.push(current);
    }
    return current;
  }

  function header({ color, move }: Turn): Line {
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
    said(text) {
      entries.push([
        { text: "● ", tone: "you" },
        { text: "You", tone: "you", bold: true },
      ]);
      entries.push([{ text: `  ${text}` }]);
      current = undefined;
    },
    comment(color, text) {
      // Some models pad what they say with line breaks. The game file keeps it as it was sent.
      const said = text.trim();
      if (!said) return;
      turnOf(color).lines.push(...said.split("\n").map((line) => [{ text: `  ${line}` }]));
    },
    warn(message) {
      entries.push([{ text: `! ${message}`, tone: "bad" }]);
    },
    lines() {
      return entries.flatMap((entry, index) => [
        // A message of the user stays under its header.
        ...(index > 0 && !headed(entries[index - 1]) ? [[]] : []),
        ...("color" in entry ? [header(entry), ...entry.lines] : [entry]),
      ]);
    },
  };
}
