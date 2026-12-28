import { bg, bold, fg, StyledText, type TextChunk } from "@opentui/core";
import type { Command } from "./commands.ts";
import { plainText, type Line, type Tone } from "./text.ts";
import type { Figures, Side } from "./view.ts";

const TONES: Record<Tone, string> = {
  you: "#9ece6a",
  white: "#7dcfff",
  black: "#bb9af7",
  good: "#9ece6a",
  bad: "#f7768e",
  busy: "#e0af68",
  dim: "#8f99c0",
  command: "#e0af68",
};
/** The background of the chosen command. */
const CHOSEN = "#7dcfff";

/** Turns lines into what OpenTUI draws. */
export function paint(lines: readonly Line[]): StyledText {
  const chunks: TextChunk[] = [];
  const add = (chunk: TextChunk) => chunks.push(...new StyledText([chunk]).chunks);
  for (const [index, line] of lines.entries()) {
    if (index > 0) add(fg(TONES.dim)("\n"));
    for (const { text, tone, bold: strong } of line) {
      // Plain text keeps the colours of the terminal.
      const coloured: TextChunk = tone ? fg(TONES[tone])(text) : { __isChunk: true, text };
      add(strong ? bold(coloured) : coloured);
    }
  }
  return new StyledText(chunks);
}

/**
 * The menu of commands, one per line, with the chosen one marked.
 *
 * @param described Whether there is room to say what each one does.
 */
export function menuText(
  commands: readonly Command[],
  chosen: number,
  described: boolean,
): StyledText {
  const chunks: TextChunk[] = [];
  const add = (chunk: TextChunk) => chunks.push(...new StyledText([chunk]).chunks);
  // The descriptions line up two spaces after the longest name.
  const width = Math.max(0, ...commands.map(({ name }) => name.length)) + 2;
  for (const [index, { name, description }] of commands.entries()) {
    if (index > 0) add(fg(TONES.dim)("\n"));
    const label = ` ${name.padEnd(width)}`;
    const about = described ? `${description} ` : "";
    if (index === chosen) add(bg(CHOSEN)(fg("#14161f")(`${label}${about}`)));
    else {
      add(fg(TONES.command)(label));
      add(fg(TONES.dim)(about));
    }
  }
  return new StyledText(chunks);
}

/** A side as the panel heads it. */
export function sideLine({ name, color, active }: Side): Line {
  return [
    { text: active ? "● " : "○ ", tone: active ? "busy" : "dim" },
    { text: name.length > 18 ? `${name.slice(0, 17)}…` : name, bold: true },
    { text: `  ${color === "white" ? "White" : "Black"}`, tone: "dim" },
  ];
}

/**
 * The figures under the board, `width` characters wide.
 *
 * @param numbered Whether to say the move number, which a short screen leaves out.
 */
export function figureLines(
  { move, white, black }: Figures,
  width: number,
  numbered = true,
): Line[] {
  const row = (label: string, value: string | number | undefined): Line => [
    { text: label, tone: "dim" },
    { text: String(value ?? "–").padStart(width - label.length) },
  ];
  const models = [white, black].filter((side) => side.model);
  return [
    ...(numbered ? [row("Move", move)] : []),
    ...models.flatMap(({ name, color, model }) => [
      // With one model, the panel has already named it.
      ...(models.length > 1 ? [[{ text: name.slice(0, width), tone: color }]] : []),
      row("Rejected", model?.rejected),
      row("Tokens in", model?.inputTokens),
      row("Tokens out", model?.outputTokens),
      // A part of the line above, not a figure to add to it.
      row("  Reasoning", model?.reasoningTokens),
    ]),
  ];
}

/** The figures of the one model of a game, on one line if `width` characters take them. */
export function tallyLines({ move, white, black }: Figures, width: number): Line[] {
  const engine = white.engine ?? black.engine;
  if (engine !== undefined) {
    return [[{ text: "Move ", tone: "dim" }, { text: String(move) }, { text: ` · ${engine}` }]];
  }
  const { rejected, inputTokens, outputTokens, reasoningTokens } = white.model ?? black.model ?? {};
  const figure = (label: string, value: number | undefined): Line => [
    { text: `${label} `, tone: "dim" },
    { text: String(value ?? "–") },
  ];
  const reasoning: Line =
    reasoningTokens === undefined ? [] : [{ text: ` (${reasoningTokens} reasoning)`, tone: "dim" }];
  const game: Line = [...figure("Move", move), { text: " · " }, ...figure("Rejected", rejected)];
  const tokens: Line = [
    ...figure("Tokens in", inputTokens),
    { text: " · " },
    ...figure("out", outputTokens),
    ...reasoning,
  ];
  const whole: Line = [...game, { text: " · " }, ...tokens];
  const fits = (line: Line) => plainText([line]).length <= width;
  if (fits(whole)) return [whole];
  if (fits(tokens)) return [game, tokens];
  // The reasoning, a part of the tokens out, takes a line of its own.
  return [game, tokens.slice(0, -reasoning.length), [{ text: " ", tone: "dim" }, ...reasoning]];
}

/** The moves of the game, a numbered line for each pair. */
export function moveRows(moves: readonly string[]): Line[] {
  const lines: Line[] = [];
  for (let index = 0; index < moves.length; index += 2) {
    lines.push([
      { text: `${index / 2 + 1}.`.padEnd(5), tone: "dim" },
      { text: (moves[index] ?? "").padEnd(9) },
      { text: moves[index + 1] ?? "" },
    ]);
  }
  return lines;
}
