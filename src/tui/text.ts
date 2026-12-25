/** Coloured text as data, so that what a screen says can be decided without drawing it. */

/** What a piece of text is about. The screen chooses the colour. */
export type Tone = "you" | "white" | "black" | "good" | "bad" | "busy" | "dim" | "command";

/** A run of text of one kind. */
export interface Span {
  /** What it says. */
  text: string;
  /** Plain text when absent. */
  tone?: Tone;
  /** Whether it stands out. */
  bold?: boolean;
}

/** One line on screen, before wrapping. */
export type Line = readonly Span[];

/** The words of `lines`, without their looks. */
export function plainText(lines: readonly Line[]): string {
  return lines.map((line) => line.map((span) => span.text).join("")).join("\n");
}
