import { expect, test } from "bun:test";
import { createMockProvider, type TokenUsage, withUsage } from "../../src/llm/index.ts";

test("adds up the tokens of the answers that report them", async () => {
  const totals: TokenUsage[] = [];
  const provider = withUsage(
    createMockProvider([
      { toolCalls: [], usage: { inputTokens: 3, outputTokens: 2 } },
      { toolCalls: [] },
      { toolCalls: [], usage: { inputTokens: 5, outputTokens: 4, reasoningTokens: 1 } },
      { toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 } },
    ]),
    (total) => totals.push(total),
  );
  const request = { model: "m", messages: [], tools: [] };

  for (let answer = 0; answer < 4; answer++) {
    await provider.complete(request, new AbortController().signal);
  }

  expect(totals).toEqual([
    { inputTokens: 3, outputTokens: 2 },
    { inputTokens: 8, outputTokens: 6, reasoningTokens: 1 },
    { inputTokens: 9, outputTokens: 7, reasoningTokens: 1 },
  ]);
});
