import { bg, bold, fg, StyledText, type TextChunk } from "@opentui/core";

const SQUARES = { light: "#c99e6c", dark: "#8a5a3b" };
/** The squares a move left and reached. */
const MOVED = { light: "#e8d56a", dark: "#b9a23c" };

/**
 * Draws the placement of a FEN: uppercase light pieces are white, lowercase dark ones black.
 *
 * @param lastMove In UCI notation. Its two squares are marked.
 */
export function boardText(fen: string, lastMove = ""): StyledText {
  const marked = [lastMove.slice(0, 2), lastMove.slice(2, 4)];
  const chunks: TextChunk[] = [];
  const plain = (text: string) => chunks.push(...new StyledText([fg("#888888")(text)]).chunks);
  const ranks = (fen.split(" ")[0] ?? "").split("/");
  for (const [row, rank] of ranks.entries()) {
    plain(`${8 - row} `);
    const squares = rank.replace(/\d/g, (empty) => " ".repeat(Number(empty)));
    for (const [column, piece] of [...squares].entries()) {
      const white = piece === piece.toUpperCase();
      const colors = marked.includes(`${"abcdefgh"[column]}${8 - row}`) ? MOVED : SQUARES;
      const square = bg((row + column) % 2 === 0 ? colors.light : colors.dark);
      chunks.push(bold(fg(white ? "#ffffff" : "#000000")(square(` ${piece} `))));
    }
    plain("\n");
  }
  plain("   a  b  c  d  e  f  g  h");
  return new StyledText(chunks);
}
