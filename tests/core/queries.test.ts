import { describe, expect, test } from "bun:test";
import { attackers, createGame, legalMoves, simulate } from "../../src/core/index.ts";

const start = createGame().snapshot().fen;
const scholar = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";

describe("legal moves from a square", () => {
  test("are only those of its piece", () => {
    expect(legalMoves(start, "g1")).toEqual(["Nf3", "Nh3"]);
    expect(legalMoves(start, "e4")).toEqual([]);
  });
});

describe("attackers", () => {
  test("lists the pieces of each color that attack a square", () => {
    expect(attackers(scholar, "f7")).toEqual({
      occupant: { color: "black", piece: "P" },
      attackedBy: { white: [{ piece: "Bc4" }, { piece: "Qh5" }], black: [{ piece: "Ke8" }] },
    });
  });

  test("marks a pinned piece, which it still lists", () => {
    const { attackedBy } = attackers("4k3/8/2n5/1B6/3P4/8/8/4K3 w - - 0 1", "d4");
    expect(attackedBy.black).toEqual([{ piece: "Nc6", pinned: true }]);
  });

  test("gives no occupant for an empty square", () => {
    expect(attackers(start, "e4").occupant).toBeUndefined();
  });

  test("refuses what is not a square", () => {
    expect(() => attackers(start, "i9")).toThrow();
  });
});

describe("simulate", () => {
  test("plays a line on a copy and says how it ends", () => {
    const { check, outcome, stopped } = simulate(scholar, ["Qxf7"]);
    expect({ check, outcome, stopped }).toEqual({
      check: true,
      outcome: { kind: "checkmate", winner: "white" },
      stopped: undefined,
    });
  });

  test("stops at the first move that cannot be played", () => {
    const { fen, stopped } = simulate(start, ["e4", "e4", "Nf3"]);
    expect(stopped).toEqual({ move: "e4", index: 1 });
    expect(fen).toContain(" b ");
  });
});
