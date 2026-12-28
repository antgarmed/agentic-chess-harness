import { expect, test } from "bun:test";
import type { ProviderConfig } from "../src/config/index.ts";
import type { PlayerEntry } from "../src/record/index.ts";
import { savedPlayer } from "../src/resume.ts";

const entry: Extract<PlayerEntry, { type: "llm" }> = {
  type: "llm",
  model: "saved-model",
  reasoningEffort: "high",
  provider: {
    name: "p",
    type: "openai-compatible",
    baseUrl: "http://elsewhere.test",
    preserveReasoning: "off",
  },
  maxIllegalAttempts: 3,
  detailedRejections: true,
  legalMovesOnRejection: true,
};

const now: ProviderConfig = {
  name: "p",
  type: "openai-compatible",
  baseUrl: "http://here.test",
  apiKeyEnv: "KEY",
  timeoutMs: 1000,
  preserveReasoning: "turn",
};

test("takes the settings of the game, and the address and key of the configuration", async () => {
  const player = await savedPlayer(entry, () => Promise.resolve(now));
  expect(player).toMatchObject({ model: "saved-model", reasoningEffort: "high" });
  expect(player.provider).toEqual({ ...now, preserveReasoning: "off" });
});

test("keeps a custom goal", async () => {
  const saved = { ...entry, goal: "custom" as const, customGoal: "Attack the king." };
  const player = await savedPlayer(saved, () => Promise.resolve(now));
  expect(player).toMatchObject({ goal: "custom", customGoal: "Attack the king." });
});

test("keeps the query tools of the game", async () => {
  const saved = { ...entry, tools: ["get_attackers" as const] };
  const player = await savedPlayer(saved, () => Promise.resolve(now));
  expect(player.tools).toEqual(["get_attackers"]);
});

test("refuses a provider that changed its type", async () => {
  const google: ProviderConfig = { ...now, type: "google" };
  await expect(savedPlayer(entry, () => Promise.resolve(google))).rejects.toThrow(
    'now of type "google"',
  );
});
