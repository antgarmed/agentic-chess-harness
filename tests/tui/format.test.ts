import { describe, expect, test } from "bun:test";
import { queryText, attemptText } from "../../src/tui/format.ts";

const attempt = (input: string) =>
  attemptText({ status: "rejected", reason: "illegal_move" }, input);

test("keeps what the model sent to one short, printable line", () => {
  expect(attempt("a\n\tb\u001b\u202e").call).toBe("play_move(a b)");
  expect(attempt("x".repeat(59) + "😀😀").call).toBe(`play_move(${"x".repeat(59)}😀…)`);
  expect(attempt("")).toEqual({ reason: "illegal move" });
});

test("says that the model got the legal moves, while it has an attempt to use them", () => {
  const rejection = { status: "rejected", reason: "illegal_move" } as const;
  expect(attemptText({ ...rejection, attemptsLeft: 2 }, "Ke2", true).reason).toBe(
    "illegal move, 2 attempts left · legal moves sent",
  );
  expect(attemptText({ ...rejection, attemptsLeft: 0 }, "Ke2", true).reason).toBe(
    "illegal move, 0 attempts left",
  );
});

describe("queries", () => {
  test.each([
    [
      "get_legal_moves",
      "{}",
      '{"status":"ok","legal_moves":["e4"]}',
      "get_legal_moves()",
      "1 move",
    ],
    [
      "get_attackers",
      '{"square":"f7"}',
      '{"status":"ok","attacked_by":{"white":["Bc4","Qh5"],"black":[]}}',
      "get_attackers(f7)",
      "white: Bc4 Qh5 · black: none",
    ],
    [
      "simulate_moves",
      '{"moves":["Qxf7"]}',
      '{"status":"ok","fen":"x b","check":true,"result":{"kind":"checkmate","winner":"white"}}',
      "simulate_moves(Qxf7)",
      "checkmate",
    ],
    [
      "simulate_moves",
      '{"moves":["e4"]}',
      '{"status":"ok","fen":"x b","check":false}',
      "simulate_moves(e4)",
      "black to move",
    ],
    ["get_attackers", "{}", '{"status":"error","error":"No."}', "get_attackers()", "No."],
  ])("tells %s %s", (name, args, result, call, answer) => {
    expect(queryText(name, args, result)).toMatchObject({ call, answer });
  });
});
