import { describe, expect, test } from "bun:test";
import { createGame, legalMoves, isMoveNotation, type Game } from "../../src/core/index.ts";

function play(game: Game, moves: string): void {
  for (const move of moves.split(" ")) {
    expect(game.submitMove(move).status).toBe("accepted");
  }
}

describe("moves", () => {
  test("starts ready and becomes active with the first accepted move", () => {
    const game = createGame();
    expect(game.snapshot()).toMatchObject({ status: "ready", turn: "white", history: [] });

    expect(game.submitMove("e4")).toEqual({ status: "accepted", san: "e4", uci: "e2e4" });
    expect(game.snapshot()).toMatchObject({ status: "active", turn: "black" });
  });

  test("accepts SAN with or without marks, UCI and zeros for castling", () => {
    const game = createGame();
    play(game, "e2e4 e5 Nf3! Nc6 Bc4 Bc5 0-0 g8f6");
    expect(game.snapshot().history.map((move) => move.san)).toEqual(
      "e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6".split(" "),
    );
  });

  test.each([
    "e5",
    "Ke2",
    "--",
    "",
    "I play e2e4",
    "e2e4q",
    "=e4",
    "Nxf3",
    "Nbf3",
    "N2f3",
    "Bg1f3",
    "bf3",
    "Ng f3",
    "Nf3 (develop)",
    "1 Nf3",
  ])("rejects %p without changing the position", (move) => {
    const game = createGame();
    const { fen } = game.snapshot();
    expect(game.submitMove(move)).toMatchObject({ status: "rejected", reason: "illegal_move" });
    expect(game.snapshot()).toMatchObject({ fen, status: "ready", illegalAttempts: 1 });
  });

  test.each([
    "Nf3",
    "Ngf3",
    "N1f3",
    "Ng1f3",
    "Ng1-f3",
    "g1f3",
    "g1-f3",
    "G1F3",
    "nf3",
    "Nf3+",
    "Nf3#",
    "Nf3.",
    " Nf3!? ",
    "1.Nf3",
    "6...Nf3",
    "1. ... Nf3",
    "1. …Nf3",
    "1… ...Nf3",
    "…Nf3",
    "Ng1 f3",
    "g1 f3",
    "♘f3",
    "♞f3",
  ])("reads %p as the knight move", (move) => {
    expect(createGame().submitMove(move)).toEqual({ status: "accepted", san: "Nf3", uci: "g1f3" });
  });

  test.each(["e4", "Pe4", "e2e4", "e2-e4", "E2E4"])("reads %p as the pawn move", (move) => {
    expect(createGame().submitMove(move)).toMatchObject({ san: "e4" });
  });

  test.each(["O-O", "0-0", "o-o", "OO", "O-O+", "e1g1", "Kg1"])("castles with %p", (move) => {
    const game = createGame({ fen: "4k3/8/8/8/8/8/8/4K2R w K - 0 1" });
    expect(game.submitMove(move)).toMatchObject({ san: "O-O" });
  });

  test("takes a capture without its mark, but not a pawn capture without its file", () => {
    const fen = "4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1";
    expect(createGame({ fen }).submitMove("d5")).toMatchObject({ reason: "illegal_move" });
    expect(createGame({ fen }).submitMove("ed5")).toMatchObject({ san: "exd5" });
  });

  test("accepts the en passant suffix", () => {
    const game = createGame({ fen: "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1" });
    expect(game.submitMove("exd6 e.p.")).toMatchObject({ san: "exd6" });
  });

  test("ignores a hint that a pinned twin makes redundant", () => {
    const game = createGame({ fen: "4k3/4r3/8/8/8/8/4N3/1N2K3 w - - 0 1" });
    expect(game.submitMove("Nbc3")).toMatchObject({ san: "Nc3" });
  });

  test("rejects an ambiguous move", () => {
    const game = createGame({ fen: "4k3/8/8/8/8/8/4K3/1N3N2 w - - 0 1" });
    expect(game.submitMove("Nd2")).toMatchObject({ reason: "illegal_move" });
    expect(game.submitMove("Nbd2")).toMatchObject({ status: "accepted" });
  });

  test.each(["e7e8", "e8"])("requires the promotion piece in %p", (move) => {
    const game = createGame({ fen: "8/4P3/8/8/8/2k5/8/4K3 w - - 0 1" });
    expect(game.submitMove(move)).toMatchObject({ reason: "promotion_required" });
  });

  test.each(["e7e8q", "e7e8Q", "e8=Q", "e8Q", "e8=q", "e8q"])("promotes with %p", (move) => {
    const game = createGame({ fen: "8/4P3/8/8/8/2k5/8/4K3 w - - 0 1" });
    expect(game.submitMove(move)).toMatchObject({ status: "accepted", uci: "e7e8q" });
  });
});

describe("illegal attempts", () => {
  test("forfeits the limited side on the last attempt", () => {
    const game = createGame({ maxIllegalAttempts: { white: 3 } });
    expect(game.submitMove("e5")).toMatchObject({ attemptsLeft: 2 });
    expect(game.miss()).toMatchObject({ reason: "no_move", attemptsLeft: 1 });
    expect(game.submitMove("e5")).toMatchObject({ attemptsLeft: 0 });
    expect(game.snapshot()).toMatchObject({
      status: "finished",
      outcome: { kind: "illegal_attempts", winner: "black" },
    });
    expect(game.submitMove("e4")).toEqual({ status: "rejected", reason: "turn_over" });
  });

  test("resets the count after a legal move and leaves the other side unlimited", () => {
    const game = createGame({ maxIllegalAttempts: { black: 2 } });
    for (let i = 0; i < 5; i++) expect(game.submitMove("e5")).not.toHaveProperty("attemptsLeft");
    play(game, "e4");
    game.submitMove("e4");
    play(game, "e5 Nf3");
    expect(game.submitMove("e4")).toMatchObject({ attemptsLeft: 1 });
  });

  test("refuses a limit that is not a positive integer", () => {
    expect(() => createGame({ maxIllegalAttempts: { white: 0 } })).toThrow(RangeError);
  });
});

describe("outcomes", () => {
  test("checkmate", () => {
    const game = createGame();
    play(game, "f3 e5 g4 Qh4");
    expect(game.snapshot().outcome).toEqual({ kind: "checkmate", winner: "black" });
  });

  test.each([
    ["stalemate", "7k/8/5K2/8/8/8/8/6Q1 w - - 0 1", "Qg6"],
    ["insufficient_material", "4k3/8/8/8/8/8/3p4/4K3 w - - 0 1", "Kxd2"],
    ["fifty_moves", "4k3/8/8/8/8/8/8/R3K3 w - - 99 80", "Ra2"],
  ] as const)("draw by %s", (reason, fen, move) => {
    const game = createGame({ fen });
    play(game, move);
    expect(game.snapshot().outcome).toEqual({ kind: "draw", reason });
  });

  test("draw by threefold repetition", () => {
    const game = createGame();
    play(game, "Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1");
    expect(game.snapshot().status).toBe("active");
    play(game, "Ng8");
    expect(game.snapshot().outcome).toEqual({ kind: "draw", reason: "threefold_repetition" });
  });

  test("counts a position again when its only en passant capture was illegal", () => {
    const game = createGame({ fen: "8/8/8/8/k2p3R/8/4P3/4K3 w - - 0 1" });
    play(game, "e4 Kb5 Rh5+ Ka4 Rh4 Kb5 Rh5+ Ka4 Rh4");
    expect(game.snapshot().outcome).toEqual({ kind: "draw", reason: "threefold_repetition" });
  });

  test("keeps its own copy of the limits and of the history", () => {
    const maxIllegalAttempts = { white: 1 };
    const game = createGame({ maxIllegalAttempts });
    const before = game.snapshot();
    maxIllegalAttempts.white = 5;
    play(game, "e4 e5");
    game.miss();
    expect(game.snapshot().outcome?.kind).toBe("illegal_attempts");
    expect(before.history).toHaveLength(0);
  });

  test("tells apart positions that differ in castling rights", () => {
    const game = createGame({ fen: "4k3/8/8/8/8/8/8/4K2R w K - 0 1" });
    play(game, "Rg1 Kd8 Rh1 Ke8 Rg1 Kd8 Rh1 Ke8");
    expect(game.snapshot().status).toBe("active");
  });

  test("is already finished when the starting position is", () => {
    const game = createGame({ fen: "7k/6Q1/6K1/8/8/8/8/8 b - - 0 1" });
    expect(game.snapshot()).toMatchObject({ status: "finished", outcome: { winner: "white" } });
    expect(game.miss()).toEqual({ status: "rejected", reason: "turn_over" });
  });

  test("checkmate beats the fifty move rule", () => {
    const game = createGame({ fen: "7k/8/6K1/8/8/8/8/R7 w - - 99 80" });
    play(game, "Ra8");
    expect(game.snapshot().outcome).toEqual({ kind: "checkmate", winner: "white" });
  });

  test("resignation, only once", () => {
    const game = createGame();
    game.resign("white");
    game.resign("black");
    expect(game.snapshot().outcome).toEqual({ kind: "resignation", winner: "black" });
  });
});

describe("move limit", () => {
  test("stops the game once both sides have made their moves", () => {
    const game = createGame({ maxMoves: 1 });
    game.submitMove("e4");
    expect(game.snapshot().status).toBe("active");
    game.submitMove("e5");
    expect(game.snapshot().outcome).toEqual({ kind: "move_limit" });
  });

  test("gives way to a result on the board", () => {
    const game = createGame({ maxMoves: 2 });
    for (const move of ["f3", "e5", "g4", "Qh4"]) game.submitMove(move);
    expect(game.snapshot().outcome).toEqual({ kind: "checkmate", winner: "black" });
  });
});

test.each(["e4", "1. e4", "e2-e4", "g1 f3", "O-O", "0-0-0", "e8=Q", "♘f3", "E2E4", "e4?"])(
  "reads %p as written like a move",
  (text) => {
    expect(isMoveNotation(text)).toBe(true);
  },
);

test.each(["hello", "Nf3 is good", "¿e4?", "why e4", "Cf3", "e44", "Nf9"])(
  "does not read %p as written like a move",
  (text) => {
    expect(isMoveNotation(text)).toBe(false);
  },
);

describe("legal moves", () => {
  test("do not mark checks or mates, so the list points at no move", () => {
    const moves = legalMoves("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4");
    for (const move of ["Qxf7", "Qxe5", "Bxf7"]) expect(moves).toContain(move);
    expect(moves.filter((move) => /[+#]/.test(move))).toEqual([]);
  });
});
