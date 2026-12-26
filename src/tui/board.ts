import { bg, bold, fg, StyledText, type TextChunk } from "@opentui/core";

const SQUARES = { light: "#c99e6c", dark: "#8a5a3b" };
/** The squares a move left and reached. */
// Dark enough for a white piece to stand out on them.
const MOVED = { light: "#b5ad45", dark: "#8c8628" };

/** The size of {@link boardText}, rank and file names included. */
export const SMALL_BOARD = { width: 27, height: 9 };

/** The size of {@link bigBoardText}, rank and file names included. */
export const BIG_BOARD = { width: 58, height: 25 };

/**
 * The pieces of the big board, 7 by 6 pixels each. A character cell holds two pixels, one above the
 * other. Drawn with blocks because a chess symbol is one cell, and some terminals show the pawn as
 * an emoji.
 */
const SPRITES: Readonly<Record<string, readonly string[]>> = {
  p: [".......", ".......", "..###..", "..###..", "...#...", "..###.."],
  r: [".......", ".#.#.#.", ".#####.", "..###..", "..###..", ".#####."],
  n: [".......", "...##..", "..####.", ".##.##.", "...##..", ".#####."],
  b: [".......", "...#...", "..#.#..", "..###..", "...#...", ".#####."],
  q: [".......", ".#.#.#.", ".#.#.#.", ".#####.", "..###..", ".#####."],
  k: [".......", "...#...", "..###..", "...#...", ".#####.", ".#####."],
};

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

/** Like {@link boardText}, with squares of 7 by 3 characters and drawn pieces. */
export function bigBoardText(fen: string, lastMove = ""): StyledText {
  const marked = [lastMove.slice(0, 2), lastMove.slice(2, 4)];
  const chunks: TextChunk[] = [];
  const add = (chunk: TextChunk) => chunks.push(...new StyledText([chunk]).chunks);
  const plain = (text: string) => add(fg("#888888")(text));
  const ranks = (fen.split(" ")[0] ?? "").split("/");
  for (const [row, rank] of ranks.entries()) {
    const squares = [...rank.replace(/\d/g, (empty) => " ".repeat(Number(empty)))];
    for (let line = 0; line < 3; line++) {
      plain(line === 1 ? `${8 - row} ` : "  ");
      for (const [column, piece] of squares.entries()) {
        const colors = marked.includes(`${"abcdefgh"[column]}${8 - row}`) ? MOVED : SQUARES;
        const square = bg((row + column) % 2 === 0 ? colors.light : colors.dark);
        const color = fg(piece === piece.toUpperCase() ? "#ffffff" : "#000000");
        const sprite = SPRITES[piece.toLowerCase()];
        const top = sprite?.[line * 2] ?? "";
        const bottom = sprite?.[line * 2 + 1] ?? "";
        let pixels = "";
        for (let x = 0; x < 7; x++) {
          const upper = top[x] === "#";
          const lower = bottom[x] === "#";
          pixels += upper && lower ? "█" : upper ? "▀" : lower ? "▄" : " ";
        }
        add(color(square(pixels)));
      }
      plain("\n");
    }
  }
  plain("     a      b      c      d      e      f      g      h");
  return new StyledText(chunks);
}
