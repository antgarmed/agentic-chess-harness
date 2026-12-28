import { bg, bold, fg, StyledText, type TextChunk } from "@opentui/core";
import type { Color } from "../core/index.ts";

const SQUARES = { light: "#c99e6c", dark: "#8a5a3b" };
/** The squares a move left and reached. */
// Dark enough for a white piece to stand out on them.
const MOVED = { light: "#b5ad45", dark: "#8c8628" };
/** The square of the piece picked with the mouse, and those offering a promotion. */
const PICKED = "#5fa8d3";

/** What the user has picked with the mouse, to be shown on the board. */
export interface Picked {
  /** The square of the picked piece. */
  selected?: string;
  /** The pieces offered for a promotion, drawn over what their squares hold. */
  choices?: readonly { square: string; piece: string }[];
}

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
  r: [".......", ".##.##.", ".#####.", ".#####.", ".#####.", "#######"],
  n: [".......", "...##..", "..####.", ".##.##.", "...##..", ".#####."],
  b: [".......", "...#...", "..#.#..", "..###..", "...#...", ".#####."],
  q: [".......", "#.#.#.#", "##.#.##", ".#####.", "..###..", ".#####."],
  k: [".......", "...#...", "..###..", "...#...", ".#####.", ".#####."],
};

/** What a square shows: its background and its piece, a space when empty. */
function square(
  name: string,
  piece: string,
  shade: "light" | "dark",
  marked: readonly string[],
  { selected, choices }: Picked,
) {
  const choice = choices?.find((offered) => offered.square === name);
  if (choice) return { piece: choice.piece, color: PICKED };
  const colors = marked.includes(name) ? MOVED : SQUARES;
  return { piece, color: name === selected ? PICKED : colors[shade] };
}

/**
 * The name of the square drawn at column `x` and row `y` of a board of `size`, seen from `side`.
 * `undefined` on the names around the board.
 */
export function squareAt(
  x: number,
  y: number,
  size: typeof SMALL_BOARD,
  side: Color = "white",
): string | undefined {
  // Two columns take the rank names, and one row the file names.
  const column = Math.floor((x - 2) / Math.floor((size.width - 2) / 8));
  const row = Math.floor(y / Math.floor((size.height - 1) / 8));
  if (column < 0 || column > 7 || row < 0 || row > 7) return undefined;
  const turned = side === "black";
  return `${"abcdefgh"[turned ? 7 - column : column]}${turned ? row + 1 : 8 - row}`;
}

/**
 * The squares of a FEN as `side` sees them, top row first, and the names of what is shown. The
 * colour of a square does not change: turned around, the board has the same ones.
 */
function seenFrom(fen: string, side: Color) {
  const turned = side === "black";
  const ranks = (fen.split(" ")[0] ?? "")
    .split("/")
    .map((rank) => [...rank.replace(/\d/g, (empty) => " ".repeat(Number(empty)))]);
  if (turned) for (const rank of ranks.reverse()) rank.reverse();
  const files = [..."abcdefgh"];
  if (turned) files.reverse();
  return {
    ranks,
    files,
    rankName: (row: number) => (turned ? row + 1 : 8 - row),
    fileName: (column: number) => files[column],
  };
}

/**
 * Draws the placement of a FEN: uppercase light pieces are white, lowercase dark ones black.
 *
 * @param lastMove In UCI notation. Its two squares are marked.
 * @param side Who looks at the board, and so has their pieces at the bottom.
 * @param picked What the user has picked with the mouse.
 */
export function boardText(
  fen: string,
  lastMove = "",
  side: Color = "white",
  picked: Picked = {},
): StyledText {
  const marked = [lastMove.slice(0, 2), lastMove.slice(2, 4)];
  const chunks: TextChunk[] = [];
  const plain = (text: string) => chunks.push(...new StyledText([fg("#888888")(text)]).chunks);
  const { ranks, rankName, fileName, files } = seenFrom(fen, side);
  for (const [row, squares] of ranks.entries()) {
    plain(`${rankName(row)} `);
    for (const [column, held] of squares.entries()) {
      const name = `${fileName(column)}${rankName(row)}`;
      const shade = (row + column) % 2 === 0 ? "light" : "dark";
      const { piece, color } = square(name, held, shade, marked, picked);
      const white = piece === piece.toUpperCase();
      chunks.push(bold(fg(white ? "#ffffff" : "#000000")(bg(color)(` ${piece} `))));
    }
    plain("\n");
  }
  plain(`   ${files.join("  ")}`);
  return new StyledText(chunks);
}

/** Like {@link boardText}, with squares of 7 by 3 characters and drawn pieces. */
export function bigBoardText(
  fen: string,
  lastMove = "",
  side: Color = "white",
  picked: Picked = {},
): StyledText {
  const marked = [lastMove.slice(0, 2), lastMove.slice(2, 4)];
  const chunks: TextChunk[] = [];
  const add = (chunk: TextChunk) => chunks.push(...new StyledText([chunk]).chunks);
  const plain = (text: string) => add(fg("#888888")(text));
  const { ranks, rankName, fileName, files } = seenFrom(fen, side);
  for (const [row, squares] of ranks.entries()) {
    for (let line = 0; line < 3; line++) {
      plain(line === 1 ? `${rankName(row)} ` : "  ");
      for (const [column, held] of squares.entries()) {
        const name = `${fileName(column)}${rankName(row)}`;
        const shade = (row + column) % 2 === 0 ? "light" : "dark";
        const { piece, color: ground } = square(name, held, shade, marked, picked);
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
        add(color(bg(ground)(pixels)));
      }
      plain("\n");
    }
  }
  plain(`     ${files.join("      ")}`);
  return new StyledText(chunks);
}
