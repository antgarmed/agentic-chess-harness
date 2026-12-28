import { expect, test } from "bun:test";
import { gameTitle } from "../src/options.ts";

const luna = { name: "luna", model: "luna-model", provider: "p" };
const unnamed = { model: "m", provider: "local", reasoningEffort: "high" };

test.each([
  [{ black: unnamed }, "m (local) · high effort"],
  [{ black: luna }, "luna · luna-model (p) · default effort"],
  [{ white: luna }, "luna · luna-model (p) · default effort · you play black"],
  [{ white: luna, black: unnamed }, "luna (white) vs m (black)"],
])("titles a game with %j", (models, title) => {
  expect(gameTitle(models)).toBe(`Agentic Chess Harness · ${title}`);
});
