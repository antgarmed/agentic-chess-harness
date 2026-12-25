import { expect, test } from "bun:test";
import { attemptText } from "../../src/tui/format.ts";

const attempt = (input: string) =>
  attemptText({ status: "rejected", reason: "illegal_move" }, input);

test("keeps what the model sent to one short, printable line", () => {
  expect(attempt("a\n\tb\u001b\u202e").call).toBe("play_move(a b)");
  expect(attempt("x".repeat(59) + "😀😀").call).toBe(`play_move(${"x".repeat(59)}😀…)`);
  expect(attempt("")).toEqual({ reason: "illegal move" });
});
