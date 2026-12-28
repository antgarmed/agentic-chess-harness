import { describe, expect, test } from "bun:test";
import {
  createOpenAiCompatibleProvider,
  ProviderError,
  type ModelRequest,
  type ReasoningRetention,
} from "../../src/llm/index.ts";
import { events, trickle } from "./sse.ts";

const request: ModelRequest = {
  model: "m",
  messages: [
    { role: "system", content: "s" },
    { role: "assistant", toolCalls: [{ id: "1", name: "play_move", arguments: "{}" }] },
    { role: "tool", toolCallId: "1", content: "r" },
    { role: "assistant", toolCalls: [] },
  ],
  tools: [{ name: "play_move", description: "d", parameters: { type: "object" } }],
};

function provider(
  respond: (init: RequestInit) => Response | Promise<Response>,
  apiKey?: string,
  timeoutMs = 50,
) {
  const urls: string[] = [];
  const made = createOpenAiCompatibleProvider({
    baseUrl: "http://host/v1/",
    timeoutMs,
    ...(apiKey && { apiKey }),
    fetch: async (url, init) => {
      urls.push(url);
      return respond(init);
    },
  });
  return { made, urls };
}

const answer = (message: Record<string, unknown>, finish = "stop") => {
  const calls = message["tool_calls"] as object[] | undefined;
  const delta = {
    ...message,
    ...(calls && { tool_calls: calls.map((call, index) => ({ index, ...call })) }),
  };
  return events([
    { choices: [{ delta }] },
    { choices: [{ delta: {}, finish_reason: finish }] },
    { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } },
    "[DONE]",
  ]);
};

const complete = (made: ReturnType<typeof provider>["made"]) =>
  made.complete(request, new AbortController().signal);

/** A request that only ends when it is aborted. */
const hang = (init: RequestInit) =>
  new Promise<Response>((_, reject) => {
    if (init.signal?.aborted) reject(new Error("aborted"));
    init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
  });

describe("request", () => {
  test("uses the Chat Completions format and the key", async () => {
    let sent: RequestInit = {};
    const { made, urls } = provider((init) => {
      sent = init;
      return answer({ content: "hi" });
    }, "secret");
    await complete(made);

    expect(urls).toEqual(["http://host/v1/chat/completions"]);
    expect(sent.headers).toMatchObject({ authorization: "Bearer secret" });
    expect(JSON.parse(sent.body as string)).toEqual({
      model: "m",
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        { role: "system", content: "s" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "1", type: "function", function: { name: "play_move", arguments: "{}" } },
          ],
        },
        { role: "tool", tool_call_id: "1", content: "r" },
        { role: "assistant", content: "" },
      ],
      tools: [{ type: "function", function: request.tools[0] }],
    });
  });

  test("never resends a call that a server would refuse", async () => {
    let sent = "";
    const { made } = provider((init) => {
      sent = init.body as string;
      return answer({ content: "" });
    });
    const calls = ['{"move":', "", "[1]", '"e5"'].map((args, id) => ({
      id: String(id),
      name: id === 0 ? "functions.play_move" : "",
      arguments: args,
    }));
    await made.complete(
      { ...request, messages: [{ role: "assistant", toolCalls: calls }] },
      new AbortController().signal,
    );
    const body = JSON.parse(sent) as {
      messages: { tool_calls: { function: { name: string; arguments: string } }[] }[];
    };
    const functions = body.messages[0]?.tool_calls.map((call) => call.function) ?? [];
    expect(functions.map((fn) => fn.arguments)).toEqual(["{}", "{}", "{}", "{}"]);
    expect(functions.map((fn) => fn.name)).toEqual([
      "functions_play_move",
      "unknown",
      "unknown",
      "unknown",
    ]);
  });

  test.each([
    ["low", "low"],
    [undefined, undefined],
  ])("asks for the reasoning effort %s", async (reasoningEffort, sentEffort) => {
    let body = "";
    const made = createOpenAiCompatibleProvider({
      baseUrl: "http://host/v1",
      timeoutMs: 1000,
      fetch: (_, init) => {
        body = init.body as string;
        return Promise.resolve(answer({ content: "" }));
      },
    });
    await made.complete(
      { ...request, ...(reasoningEffort !== undefined && { reasoningEffort }) },
      new AbortController().signal,
    );
    expect((JSON.parse(body) as Record<string, unknown>)["reasoning_effort"]).toBe(sentEffort);
  });

  test("sends no authorization without a key", async () => {
    let headers: unknown;
    const { made } = provider((init) => {
      headers = init.headers;
      return answer({ content: "" });
    });
    await complete(made);
    expect(headers).not.toHaveProperty("authorization");
  });
});

describe("reasoning", () => {
  const thought = () =>
    answer({
      reasoning_content: "why",
      tool_calls: [{ id: "a", function: { name: "play_move", arguments: '{"move":"e5"}' } }],
    });

  /** The assistant message that the second request sends back. */
  async function replayed(preserveReasoning?: ReasoningRetention, turnStart?: number) {
    const bodies: string[] = [];
    const made = createOpenAiCompatibleProvider({
      baseUrl: "http://host/v1",
      timeoutMs: 1000,
      ...(preserveReasoning !== undefined && { preserveReasoning }),
      fetch: (_, init) => {
        bodies.push(init.body as string);
        return Promise.resolve(thought());
      },
    });
    const signal = new AbortController().signal;
    const first = await made.complete(request, signal);
    expect(first.text).toBeUndefined();
    await made.complete(
      {
        ...request,
        ...(turnStart !== undefined && { turnStart }),
        messages: [
          { role: "assistant", toolCalls: first.toolCalls, providerData: first.providerData },
          { role: "tool", toolCallId: "a", content: "r" },
        ],
      },
      signal,
    );
    return (JSON.parse(bodies[1] ?? "") as { messages: Record<string, unknown>[] }).messages[0];
  }

  test("goes back with the tool calls", async () => {
    expect(await replayed()).toMatchObject({ reasoning_content: "why" });
  });

  test.each(["turn", "game"] as const)("goes back within its turn with %s", async (retention) => {
    expect(await replayed(retention, 0)).toMatchObject({ reasoning_content: "why" });
  });

  test("stays out of later turns", async () => {
    const message = await replayed(undefined, 2);
    expect(message).toHaveProperty("tool_calls");
    expect(message).not.toHaveProperty("reasoning_content");
  });

  test("goes back in later turns when kept for the game", async () => {
    expect(await replayed("game", 2)).toMatchObject({ reasoning_content: "why" });
  });

  test("stays out when turned off", async () => {
    const message = await replayed("off");
    expect(message).toHaveProperty("tool_calls");
    expect(message).not.toHaveProperty("reasoning_content");
  });
});

describe("response", () => {
  test("tells the reasoning tokens apart, only when the server reports them", async () => {
    const usage = {
      prompt_tokens: 3,
      completion_tokens: 9,
      completion_tokens_details: { reasoning_tokens: 7 },
    };
    const { made } = provider(() =>
      events([{ choices: [{ delta: {}, finish_reason: "stop" }], usage }]),
    );

    expect((await complete(made)).usage).toEqual({
      inputTokens: 3,
      outputTokens: 9,
      reasoningTokens: 7,
    });
  });

  test("reads text, tool calls and usage", async () => {
    const { made } = provider(() =>
      answer({
        content: "go",
        tool_calls: [
          { id: "a", function: { name: "play_move", arguments: '{"move":"e5"}' } },
          { function: { name: "play_move", arguments: { move: "e5" } } },
        ],
      }),
    );
    const response = await complete(made);
    expect(response.text).toBe("go");
    expect(response.usage).toEqual({ inputTokens: 3, outputTokens: 2 });
    expect(response.toolCalls[0]).toEqual({
      id: "a",
      name: "play_move",
      arguments: '{"move":"e5"}',
    });
    expect(response.toolCalls[1]?.id).not.toBe("");
    expect(response.toolCalls[1]?.arguments).toBe('{"move":"e5"}');
  });

  test("ignores extra fields filled in an unusual way", async () => {
    const { made, urls } = provider(() =>
      events([
        { effective_sampler_parameters: {} },
        { choices: [{ delta: { role: "model", reasoning: { effort: "x" }, content: "hi" } }] },
        { choices: [{ delta: {}, finish_reason: "stop" }], usage: { total_tokens: 3 } },
        "[DONE]",
      ]),
    );
    expect(await complete(made)).toMatchObject({ text: "hi", toolCalls: [] });
    expect(await complete(made)).not.toHaveProperty("usage");
    expect(urls[0]).toBe("http://host/v1/chat/completions");
  });

  test.each([
    [401, "auth"],
    [403, "auth"],
    [429, "rate_limit"],
    [504, "timeout"],
    [500, "network"],
    [400, "bad_response"],
  ] as const)("maps HTTP %d to %s", async (status, code) => {
    const { made } = provider(() => Response.json({ error: { message: "why" } }, { status }));
    expect(
      await complete(made).catch((error: ProviderError) => [error.code, error.message]),
    ).toEqual([code, `HTTP ${status}: why`]);
  });

  test.each([
    { error: { message: "upstream secret down" } },
    { choices: [{ finish_reason: "error", error: { message: "upstream secret down" } }] },
    { choices: [{ finish_reason: "error", message: { content: "" } }] },
  ])("treats a failure inside a successful answer as technical", async (body) => {
    for (const respond of [() => Response.json(body), () => events([body])]) {
      const { made } = provider(respond, "secret");
      const error = await complete(made).catch((thrown: ProviderError) => thrown);
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).message).toStartWith("The server failed: ");
      expect((error as ProviderError).message).not.toContain("secret");
    }
  });

  test("keeps the key out of network errors", async () => {
    const { made } = provider(() => Promise.reject(new Error("bad header secret")), "secret");
    const error = await complete(made).catch((thrown: Error) => thrown.message);
    expect(error).toContain("[redacted]");
    expect(error).not.toContain("secret");
  });

  test("keeps the key out of error messages", async () => {
    const { made } = provider(() => new Response("bad key secret", { status: 401 }), "secret");
    const error = await complete(made).catch((thrown: Error) => thrown.message);
    expect(error).toBe("HTTP 401: bad key [redacted]");
  });

  test.each([
    ["not a stream", () => new Response("<html>")],
    ["plain JSON", () => Response.json({ choices: [{ message: { content: "hi" } }] })],
    ["an event that is not JSON", () => events(["<html>"])],
    ["cut off", () => answer({ content: "Nf" }, "length")],
    ["nameless call", () => answer({ tool_calls: [{ id: "1" }] })],
  ])("rejects an answer that is %s", async (_, respond) => {
    const { made } = provider(respond);
    expect(await complete(made).catch((error: ProviderError) => error.code)).toBe("bad_response");
  });

  test("reports network failures and timeouts", async () => {
    const broken = provider(() => Promise.reject(new Error("refused")));
    expect(await complete(broken.made).catch((e: ProviderError) => e.code)).toBe("network");
    const slow = provider(hang);
    expect(await complete(slow.made).catch((e: ProviderError) => e.code)).toBe("timeout");
  });

  test("throws the abort reason when cancelled", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const { made } = provider(hang);
    const pending = made.complete(request, controller.signal).catch((thrown: unknown) => thrown);
    controller.abort(reason);
    expect(await pending).toBe(reason);
  });
});

describe("streaming", () => {
  const event = (delta: object, finish?: string) =>
    `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;
  const silent = [": keep-alive\n\n", event({ role: "assistant", content: "" })];

  /** Completes against `respond` and records when the answer started. */
  async function run(respond: () => Response, timeoutMs?: number) {
    let reports = 0;
    const { made } = provider(respond, undefined, timeoutMs);
    const result = await made
      .complete(request, new AbortController().signal, () => (reports += 1))
      .catch((error: ProviderError) => error);
    return { result, reports };
  }

  test.each([
    ["reasoning", { reasoning: "hm" }],
    ["text", { content: "hm" }],
    ["a tool call", { tool_calls: [{ index: 0, function: { name: "play_move" } }] }],
  ])("reports each piece of content, here %s", async (_, delta) => {
    const answered = (pieces: string[]) =>
      run(() => trickle([...silent, ...pieces, event({}, "stop")], 1, true), 5000);
    const once = await answered([event(delta)]);
    const twice = await answered([event(delta), event({ reasoning: "more" })]);
    expect(once.reports).toBeGreaterThan(0);
    expect(twice.reports).toBe(once.reports + 1);
  });

  test("does not start on keep-alives and empty pieces", async () => {
    const { result, reports } = await run(() => trickle(silent, 1));
    expect(reports).toBe(0);
    expect(result).toMatchObject({ code: "timeout", message: "No answer after 0.05 s" });
  });

  test("lets an answer that keeps coming take longer than the timeout", async () => {
    const pieces = Array.from({ length: 8 }, () => event({ reasoning: "a" }));
    // Nine pieces 100 ms apart take longer than the 500 ms allowed for one silence.
    const { result } = await run(
      () => trickle([...pieces, event({ content: "go" }, "stop")], 100, true),
      500,
    );
    expect(result).toMatchObject({ text: "go" });
  });

  test("times out when the answer stops", async () => {
    const { result } = await run(() => trickle([event({ content: "Nf" })], 1), 500);
    expect(result).toMatchObject({ code: "timeout", message: "The answer stopped for 0.5 s" });
  });

  test("never returns a call of an answer that was cut off", async () => {
    const call = { index: 0, function: { name: "play_move", arguments: '{"move":"e5"}' } };
    const { result } = await run(() => trickle([event({ tool_calls: [call] })], 1, true), 5000);
    expect(result).toMatchObject({
      code: "network",
      message: "The answer was cut off before it was complete",
    });
  });

  test("does not wait for the connection to close after the answer", async () => {
    const { result } = await run(
      () => trickle([event({ content: "go" }, "stop"), "data: [DONE]\n\n"], 1),
      5000,
    );
    expect(result).toMatchObject({ text: "go" });
  });

  test("accepts an empty error field", async () => {
    const chunk = { choices: [{ delta: { content: "go" }, finish_reason: "stop" }], error: null };
    const { result } = await run(() => events([chunk, "[DONE]"]));
    expect(result).toMatchObject({ text: "go" });
  });

  test("does not take an empty finish reason for the end", async () => {
    const { result } = await run(() => trickle([event({ content: "Nf" }, "")], 1, true), 5000);
    expect(result).toMatchObject({ code: "network" });
  });

  test("keeps the message of a failure sent as an object of its own", async () => {
    const { result } = await run(() => events([{ object: "error", message: "overloaded" }]));
    expect(result).toMatchObject({ message: "The server failed: overloaded" });
  });

  test("puts together events split across packets", async () => {
    const whole = event({ content: "go" }, "stop").replaceAll("\n", "\r\n");
    // One character at a time, so the whole event takes far longer than the usual timeout.
    const { result } = await run(() => trickle([...whole], 2, true), 5000);
    expect(result).toMatchObject({ text: "go" });
  });

  test("throws the abort reason when cancelled midway", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const { made } = provider(() => trickle([event({ content: "Nf" })], 1), undefined, 5000);
    const pending = made
      .complete(request, controller.signal, () => controller.abort(reason))
      .catch((thrown: unknown) => thrown);
    expect(await pending).toBe(reason);
  });
});
