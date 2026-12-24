import { bg, bold, fg, StyledText, type TextChunk } from "@opentui/core";
import type { Color, Outcome, PlayedMove, Rejected } from "../core/index.ts";

/** Draws the placement of a FEN: uppercase light pieces are white, lowercase dark ones black. */
export function boardText(fen: string): StyledText {
  const chunks: TextChunk[] = [];
  const plain = (text: string) => chunks.push(...new StyledText([fg("#888888")(text)]).chunks);
  const ranks = (fen.split(" ")[0] ?? "").split("/");
  for (const [row, rank] of ranks.entries()) {
    plain(`${8 - row} `);
    const squares = rank.replace(/\d/g, (empty) => " ".repeat(Number(empty)));
    for (const [column, piece] of [...squares].entries()) {
      const white = piece === piece.toUpperCase();
      const square = bg((row + column) % 2 === 0 ? "#b58863" : "#769656");
      chunks.push(bold(fg(white ? "#ffffff" : "#000000")(square(` ${piece} `))));
    }
    plain("\n");
  }
  plain("   a  b  c  d  e  f  g  h");
  return new StyledText(chunks);
}

/** How each side is called on screen. */
export const SIDE: Record<Color, string> = { white: "White", black: "Black" };

/** One line of the transcript for an accepted move. */
export function moveLine(color: Color, move: PlayedMove, ply: number): string {
  return `${Math.ceil(ply / 2)}${color === "white" ? "." : "..."} ${SIDE[color]} plays ${move.san}`;
}

/** One line of the transcript for a rejected attempt. */
export function rejectionLine(color: Color, rejection: Rejected, input?: string): string {
  const left =
    rejection.attemptsLeft === undefined
      ? ""
      : `, ${rejection.attemptsLeft} ${rejection.attemptsLeft === 1 ? "attempt" : "attempts"} left`;
  // `no_move` also covers calls that could not be read.
  const reason =
    rejection.reason === "no_move" ? "no readable move" : rejection.reason.replaceAll("_", " ");
  // The model wrote it: keep it to one short line.
  const text =
    input &&
    Array.from(
      input
        .replace(/\s+/g, " ")
        .replace(/[\p{Cc}\p{Cf}]/gu, "")
        .trim(),
    );
  const sent =
    !text || text.length === 0
      ? ""
      : `"${text.length > 60 ? `${text.slice(0, 60).join("")}…` : text.join("")}", `;
  return `✗ ${SIDE[color]}: ${sent}${reason}${left}`;
}

/** What to tell the user when the move they typed is refused. */
export function refusal(input: string, rejection: Rejected): string {
  return rejection.reason === "promotion_required"
    ? `Name the new piece, for example ${input.replace(/(\s*e\.p\.)?[+#!?.]*$/, "")}=Q`
    : `Not a legal move: ${input}`;
}

/** The result of a game, from the point of view of the user, who plays white, unless `watching`. */
export function resultText(outcome: Outcome, watching = false): string {
  if (outcome.kind === "move_limit") return "No result: the move limit was reached";
  if (outcome.kind === "draw") return `Draw: ${outcome.reason.replaceAll("_", " ")}`;
  const how = {
    checkmate: "by checkmate",
    resignation: "by resignation",
    illegal_attempts: "by illegal attempts",
  }[outcome.kind];
  if (watching) return `${SIDE[outcome.winner]} wins ${how}`;
  return `${outcome.winner === "white" ? "You win" : "You lose"} ${how}`;
}
