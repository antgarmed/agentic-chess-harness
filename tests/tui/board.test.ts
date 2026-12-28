import { describe, expect, test } from "bun:test";
import { BIG_BOARD, SMALL_BOARD, squareAt } from "../../src/tui/board.ts";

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
