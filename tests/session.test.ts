import { expect, test } from "bun:test";
import { createMockProvider } from "../src/llm/index.ts";
import { createSessionFactory } from "../src/session.ts";

test.each([true, false])(
  "passes detailed rejections (%p) to the model player",
  async (detailed) => {
    const call = { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e4"}' }] };
    const provider = createMockProvider([call]);
    const session = createSessionFactory({
      provider,
      model: "m",
      maxIllegalAttempts: 3,
      detailedRejections: detailed,
    })();
    session.match.start();
    session.human.submit("e4");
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
    provider,
    model: "m",
    reasoningEffort: "high",
    maxIllegalAttempts: 3,
  })();
  session.match.start();
  session.human.submit("e4");
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(provider.requests[0]?.reasoningEffort).toBe("high");
  session.match.dispose();
});
