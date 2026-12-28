import { expect, test } from "bun:test";
import { tallyLines } from "../../src/tui/paint.ts";
import { plainText } from "../../src/tui/text.ts";
import type { Figures } from "../../src/tui/view.ts";

const side = { name: "m", color: "black", active: false } as const;
const figures: Figures = {
  picked: {},
  move: 3,
  moves: [],
  chat: [],
  remarks: [],
  paused: false,
  over: false,
  white: { ...side, name: "You", color: "white" },
  black: {
    ...side,
    model: { rejected: 0, inputTokens: 2584, outputTokens: 260, reasoningTokens: 128 },
  },
};

test.each([80, 40, 34])("fits the counters in %i columns without cutting any", (width) => {
  const lines = plainText(tallyLines(figures, width)).split("\n");
  for (const line of lines) expect(line.length).toBeLessThanOrEqual(width);
  expect(lines).toHaveLength(width === 80 ? 1 : width === 40 ? 2 : 3);
  expect(lines.join(" ")).toContain("128 reasoning");
});
