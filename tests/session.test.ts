import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMockProvider } from "../src/llm/index.ts";
import { createSessionFactory } from "../src/session.ts";

test.each([true, false])(
  "passes detailed rejections (%p) to the model player",
  async (detailed) => {
    const call = { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e4"}' }] };
    const provider = createMockProvider([call]);
    const session = createSessionFactory({
      models: { black: { provider, model: "m" } },
      maxIllegalAttempts: 3,
      detailedRejections: detailed,
    })();
    session.match.start();
    session.human?.submit("e4");
    await new Promise((resolve) => setTimeout(resolve, 0));

    const rejection = provider.requests[1]?.messages.at(-1) as { content: string };
    expect("board" in (JSON.parse(rejection.content) as object)).toBe(detailed);
    session.match.dispose();
  },
);

test("asks the model for the configured reasoning effort", async () => {
  const call = { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e5"}' }] };
  const provider = createMockProvider([call]);
  const session = createSessionFactory({
    models: { black: { provider, model: "m", reasoningEffort: "high" } },
    maxIllegalAttempts: 3,
  })();
  session.match.start();
  session.human?.submit("e4");
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(provider.requests[0]?.reasoningEffort).toBe("high");
  session.match.dispose();
});

test("plays two models against each other until the move limit", async () => {
  const play = (move: string) => ({
    toolCalls: [{ id: move, name: "play_move", arguments: JSON.stringify({ move }) }],
    usage: { inputTokens: 1, outputTokens: 1 },
  });
  const done = { toolCalls: [] };
  const white = createMockProvider([play("e4"), done]);
  const black = createMockProvider([play("e5"), done]);
  const session = createSessionFactory({
    models: { white: { provider: white, model: "a" }, black: { provider: black, model: "b" } },
    maxIllegalAttempts: 3,
    maxMoves: 1,
  })();
  session.match.start();
  await new Promise((resolve) => setTimeout(resolve, 10));

  expect(session.human).toBeUndefined();
  expect(session.match.snapshot().game.outcome).toEqual({ kind: "move_limit" });
  expect(session.usage("white")).toEqual({ inputTokens: 1, outputTokens: 1 });
  expect((black.requests[0]?.messages[0] as { content: string }).content).toContain(
    "the people watching",
  );
});

test.each([true, false])("lists legal moves (%p) to the model player", async (listed) => {
  const call = { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e4"}' }] };
  const provider = createMockProvider([call]);
  const session = createSessionFactory({
    models: { black: { provider, model: "m", legalMovesOnRejection: listed } },
    maxIllegalAttempts: 3,
  })();
  session.match.start();
  session.human?.submit("e4");
  await new Promise((resolve) => setTimeout(resolve, 0));

  const rejection = provider.requests[1]?.messages.at(-1) as { content: string };
  expect("legal_moves" in (JSON.parse(rejection.content) as object)).toBe(listed);
  session.match.dispose();
});

test("tells each model its own goal", async () => {
  const play = (move: string) => ({
    toolCalls: [{ id: move, name: "play_move", arguments: JSON.stringify({ move }) }],
  });
  const done = { toolCalls: [] };
  const white = createMockProvider([play("e4"), done]);
  const black = createMockProvider([play("e5"), done]);
  const session = createSessionFactory({
    models: {
      white: { provider: white, model: "a", goal: "win" },
      black: { provider: black, model: "b", goal: "custom", customGoal: "Lose." },
    },
    maxIllegalAttempts: 3,
    maxMoves: 1,
  })();
  session.match.start();
  await new Promise((resolve) => setTimeout(resolve, 10));

  const prompt = (provider: typeof white) =>
    (provider.requests[0]?.messages[0] as { content: string }).content;
  expect(prompt(white)).toContain("Your goal is to win the game.");
  expect(prompt(black)).toContain("Lose.");
});

test("saves a message of the user and its answer in the game file", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ach-chat-"));
  const provider = createMockProvider([{ text: "Hi!", toolCalls: [] }]);
  const session = createSessionFactory({
    models: { black: { provider, model: "m" } },
    maxIllegalAttempts: 3,
    record: { directory, version: "0" },
  })();
  session.match.start();
  session.match.say("black", "hello");
  await new Promise((resolve) => setTimeout(resolve, 0));
  session.match.dispose();
  session.close?.();

  const [file = ""] = readdirSync(directory);
  const lines = readFileSync(join(directory, file), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { type: string; text?: string });
  rmSync(directory, { recursive: true });
  expect(lines.map(({ type }) => type)).toEqual([
    "game_started",
    "chat",
    "model_request",
    "model_response",
    "comment",
  ]);
  expect(lines[1]?.text).toBe("hello");
});
