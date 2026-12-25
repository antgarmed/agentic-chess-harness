import { describe, expect, test } from "bun:test";
import {
  createChatGptProvider,
  ProviderError,
  type Message,
  type ModelRequest,
  type ReasoningRetention,
} from "../../src/llm/index.ts";
import { events } from "./sse.ts";

const request: ModelRequest = {
  model: "gpt-6-luna",
  reasoningEffort: "low",
  messages: [
    { role: "system", content: "rules" },
    { role: "user", content: "your turn" },
  ],
  tools: [{ name: "play_move", description: "d", parameters: { type: "object" } }],
};

const call = {
  type: "function_call",
  id: "fc_1",
  call_id: "call_1",
  name: "play_move",
  namespace: "harness",
  arguments: '{"move":"e5"}',
};
const thought = { type: "reasoning", id: "rs_1", encrypted_content: "sealed", summary: [] };

const answer = () =>
  events([
    { type: "response.created", response: { id: "r", created_at: 0, model: "gpt-6-luna" } },
    { type: "response.output_item.added", output_index: 0, item: thought },
    { type: "response.output_item.done", output_index: 0, item: thought },
    { type: "response.output_item.added", output_index: 1, item: { ...call, arguments: "" } },
    {
      type: "response.output_item.done",
      output_index: 1,
      item: { ...call, status: "completed" },
    },
    {
      type: "response.completed",
      response: { usage: { input_tokens: 3, output_tokens: 2 } },
    },
  ]);

function provider(
  respond: () => Response,
  accessToken: () => Promise<string> = () => Promise.resolve("tok-1"),
  preserveReasoning?: ReasoningRetention,
) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const made = createChatGptProvider({
    accessToken,
    timeoutMs: 200,
    ...(preserveReasoning !== undefined && { preserveReasoning }),
    fetch: (url, init) => {
      sent.push({
        url,
        headers: new Headers(init.headers),
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      });
      return Promise.resolve(respond());
    },
  });
  const complete = (messages: readonly Message[] = request.messages, turnStart?: number) =>
    made.complete(
      { ...request, messages, ...(turnStart !== undefined && { turnStart }) },
      new AbortController().signal,
    );
  return { sent, complete };
}

const failure = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
};

describe("ChatGPT provider", () => {
  test("sends what the plan accepts, with the token", async () => {
    const { sent, complete } = provider(answer);
    await complete();

    const [{ url, headers, body }] = sent as [(typeof sent)[number]];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(headers.get("authorization")).toBe("Bearer tok-1");
    expect(body).toMatchObject({
      model: "gpt-6-luna",
      store: false,
      stream: true,
      reasoning: { effort: "low", summary: "auto" },
      include: ["reasoning.encrypted_content"],
      input: [
        { role: "developer", content: "rules" },
        { role: "user", content: [{ type: "input_text", text: "your turn" }] },
      ],
      tools: [{ type: "namespace", name: "harness", tools: [{ name: "play_move" }] }],
    });
    for (const field of ["temperature", "max_output_tokens", "instructions", "top_p", "user"]) {
      expect(body[field]).toBeUndefined();
    }
  });

  test("tells the reasoning tokens of the Responses API apart", async () => {
    const usage = {
      input_tokens: 3,
      output_tokens: 9,
      output_tokens_details: { reasoning_tokens: 7 },
    };
    const { complete } = provider(() =>
      events([
        { type: "response.created", response: { id: "r", created_at: 0, model: "gpt-6-luna" } },
        { type: "response.completed", response: { usage } },
      ]),
    );

    expect((await complete()).usage?.reasoningTokens).toBe(7);
  });

  test("reads a tool call and sends it back with its sealed reasoning", async () => {
    const { sent, complete } = provider(answer);

    const first = await complete();
    expect(first.toolCalls).toEqual([
      { id: "call_1", name: "play_move", arguments: '{"move":"e5"}' },
    ]);
    expect(first.usage).toEqual({ inputTokens: 3, outputTokens: 2 });

    await complete([
      ...request.messages,
      { role: "assistant", toolCalls: first.toolCalls, providerData: first.providerData },
      { role: "tool", toolCallId: "call_1", content: "illegal" },
    ]);

    const input = sent[1]!.body["input"] as Record<string, unknown>[];
    expect(input.slice(2)).toMatchObject([
      { type: "reasoning", encrypted_content: "sealed" },
      { type: "function_call", call_id: "call_1", name: "play_move", namespace: "harness" },
      { type: "function_call_output", call_id: "call_1", output: "illegal" },
    ]);
  });

  test.each([
    ["game", "all_turns", true],
    ["turn", undefined, false],
    ["off", undefined, false],
  ] as const)(
    'with preserve_reasoning "%s", treats the reasoning of earlier turns',
    async (retention, context, sentBack) => {
      const { sent, complete } = provider(answer, undefined, retention);

      const first = await complete();
      await complete(
        [
          ...request.messages,
          { role: "assistant", toolCalls: first.toolCalls, providerData: first.providerData },
          { role: "tool", toolCallId: "call_1", content: "accepted" },
          { role: "user", content: "your turn again" },
        ],
        4,
      );

      const { input, reasoning } = sent[1]!.body as {
        input: { type?: string }[];
        reasoning: { context?: string };
      };
      expect(reasoning.context).toBe(context);
      expect(input.some((item) => item.type === "reasoning")).toBe(sentBack);
    },
  );

  const limit = { code: "subscription_sharing_usage_limit_exceeded", message: "limit" };

  test.each([
    ["before the answer", () => Response.json({ error: limit }, { status: 429 })],
    [
      "during the answer",
      () => events([{ type: "response.failed", sequence_number: 1, response: { error: limit } }]),
    ],
  ])("does not retry a spent plan, told %s", async (_, respond) => {
    const error = await failure(provider(respond).complete());

    expect(error).toMatchObject({ code: "rate_limit", permanent: true });
    expect(error.message).toContain("chatgpt.com/settings/usage");
  });

  test("tells a missing sign-in from a passing failure", async () => {
    const gone = () => Promise.reject(new Error("Not signed in"));
    const offline = () =>
      Promise.reject(Object.assign(new Error("Cannot reach"), { transient: true }));

    expect((await failure(provider(answer, gone).complete())).code).toBe("auth");
    expect((await failure(provider(answer, offline).complete())).code).toBe("network");
  });

  test("keeps the token out of errors", async () => {
    const { complete } = provider(() => new Response("bad token tok-1", { status: 401 }));

    expect((await failure(complete())).message).toBe("HTTP 401: bad token [redacted]");
  });

  test("takes an answer that stops early for a cut one", async () => {
    const { complete } = provider(() =>
      events([{ type: "response.output_item.added", output_index: 0, item: thought }]),
    );

    expect((await failure(complete())).code).toBe("network");
  });
});
