import { bg, bold, fg, StyledText, type TextChunk } from "@opentui/core";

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
