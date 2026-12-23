import { expect, test } from "bun:test";
import { rejectionLine } from "../../src/tui/format.ts";

const line = (input: string) =>
  rejectionLine("black", { status: "rejected", reason: "illegal_move" }, input);

test("keeps what the model sent to one short, printable line", () => {
  expect(line("a\n\tb\u001b\u202e")).toBe('✗ Black: "a b", illegal move');
  expect(line("x".repeat(59) + "😀😀")).toBe(`✗ Black: "${"x".repeat(59)}😀…", illegal move`);
  expect(line("")).toBe("✗ Black: illegal move");
});
