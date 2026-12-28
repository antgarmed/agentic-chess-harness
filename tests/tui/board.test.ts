import { describe, expect, test } from "bun:test";
import { BIG_BOARD, bigBoardText, SMALL_BOARD, squareAt } from "../../src/tui/board.ts";

describe("squareAt", () => {
  test("names the squares of both boards, from either side", () => {
    expect(squareAt(2, 0, SMALL_BOARD)).toBe("a8");
    expect(squareAt(25, 7, SMALL_BOARD)).toBe("h1");
    expect(squareAt(2, 0, SMALL_BOARD, "black")).toBe("h1");
    expect(squareAt(8, 2, BIG_BOARD)).toBe("a8");
    expect(squareAt(9, 3, BIG_BOARD)).toBe("b7");
    expect(squareAt(57, 23, BIG_BOARD, "black")).toBe("a8");
  });

  test("names none on the rank and file names", () => {
    expect(squareAt(1, 0, SMALL_BOARD)).toBeUndefined();
    expect(squareAt(26, 0, SMALL_BOARD)).toBeUndefined();
    expect(squareAt(5, 8, SMALL_BOARD)).toBeUndefined();
    expect(squareAt(10, 24, BIG_BOARD)).toBeUndefined();
  });
});

describe("bigBoardText", () => {
  test("tells a rook from a queen by the top of the piece", () => {
    // The rook on a8 and the queen on b8: skip the rank name, then take 7 columns each.
    const top = bigBoardText("rq6/8/8/8/8/8/8/8")
      .chunks.map((chunk) => chunk.text)
      .join("")
      .split("\n")[0]!;
    expect(top.slice(2, 9)).not.toBe(top.slice(9, 16));
  });
});
