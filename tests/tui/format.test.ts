import { expect, test } from "bun:test";
import { attemptText } from "../../src/tui/format.ts";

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
