import { describe, expect, test } from "bun:test";
import { Chess } from "chess.js";
import { createGame, toPgn, type Game, type PgnDetails } from "../../src/core/index.ts";

const details: PgnDetails = {
  white: { name: "Human" },
  black: { name: 'the "best"', model: "vendor/m", reasoningEffort: "low" },
  startedAt: new Date(2026, 0, 5, 12),
};

function played(moves: string[], game: Game = createGame()): Game {
  for (const move of moves) game.submitMove(move);
  return game;
}

const pgn = (game: Game) => toPgn(game.snapshot(), details);

describe("toPgn", () => {
  test("writes the details and moves of a game still on", () => {
    const text = pgn(played(["e4", "e5", "Nf3"]));
    expect(text).toContain('[Date "2026.01.05"]');
    expect(text).toContain('[White "Human"]');
    expect(text).toContain('[WhiteType "human"]');
    expect(text).toContain("[Black \"the 'best'\"]");
    expect(text).toContain('[BlackType "program"]');
    expect(text).toContain('[BlackModel "vendor/m"]');
    expect(text).toContain('[BlackReasoningEffort "low"]');
    expect(text).toContain('[Result "*"]');
    expect(text).toContain('[Termination "unterminated"]');
    expect(text).toEndWith("1. e4 e5 2. Nf3 *\n");
  });

  test("is read back by a PGN parser", () => {
    const game = played(["f3", "e5", "g4", "Qh4#"]);
    const reader = new Chess();
    reader.loadPgn(pgn(game));
    expect(reader.fen()).toBe(game.snapshot().fen);
    expect(reader.getHeaders()["Result"]).toBe("0-1");
    expect(reader.getHeaders()["Termination"]).toBe("normal");
  });

  test("writes a game without moves", () => {
    expect(pgn(createGame())).toEndWith("\n\n*\n");
  });

  test("tells a resignation before any move", () => {
    const game = createGame();
    game.resign("white");
    expect(pgn(game)).toEndWith("]\n\n{White resigns} 0-1\n");
  });

  test("tells a resignation", () => {
    const game = played(["e4"]);
    game.resign("white");
    expect(pgn(game)).toContain("1. e4 {White resigns} 0-1");
  });

  test("tells a forfeit by illegal attempts", () => {
    const game = played(["e4", "e4"], createGame({ maxIllegalAttempts: { black: 1 } }));
    expect(pgn(game)).toContain('[Termination "rules infraction"]');
    expect(pgn(game)).toContain("{Black forfeits by illegal move attempts} 1-0");
  });

  test("gives no result to a game cut off at the move limit", () => {
    const text = pgn(played(["e4", "e5"], createGame({ maxMoves: 1 })));
    expect(text).toContain('[Termination "adjudication"]');
    expect(text).toContain("{Stopped at the move limit} *");
  });

  test("keeps a move number apart when the final comment overflows the line", () => {
    const moves = "a3 Na6 g3 Nb8 Nh3 Nf6 d3 c5 b3 h5 d4 e6 Nd2 Ng4".split(" ");
    const game = played(moves);
    game.resign("white");
    const movetext = pgn(game).split("\n\n")[1]!;
    expect(movetext.replaceAll("\n", " ")).toBe(
      "1. a3 Na6 2. g3 Nb8 3. Nh3 Nf6 4. d3 c5 5. b3 h5 6. d4 e6 7. Nd2 Ng4 {White resigns} 0-1 ",
    );
    expect(movetext.split("\n").every((line) => line.length <= 80)).toBeTrue();
  });

  test("writes a draw", () => {
    const shuffle = ["Nf3", "Nf6", "Ng1", "Ng8"];
    const text = pgn(played([...shuffle, ...shuffle]));
    expect(text).toContain('[Result "1/2-1/2"]');
    expect(text).toContain("{Draw by threefold repetition}\n1/2-1/2");
  });
});
