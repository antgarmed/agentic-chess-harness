import { describe, expect, test } from "bun:test";
import {
  createOpenAiCompatibleProvider,
  ProviderError,
  type ModelRequest,
} from "../../src/llm/index.ts";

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

function provider(respond: (init: RequestInit) => Response | Promise<Response>, apiKey?: string) {
  const urls: string[] = [];
  const made = createOpenAiCompatibleProvider({
    baseUrl: "http://host/v1/",
    timeoutMs: 50,
    ...(apiKey && { apiKey }),
    fetch: async (url, init) => {
      urls.push(url);
      return respond(init);
    },
  });
  return { made, urls };
}

const answer = (message: unknown, finish = "stop") =>
  Response.json({
    choices: [{ message, finish_reason: finish }],
    usage: { prompt_tokens: 3, completion_tokens: 2 },
  });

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
  async function replayed(preserveReasoning?: boolean) {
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

  test("stays out when turned off", async () => {
    const message = await replayed(false);
    expect(message).toHaveProperty("tool_calls");
    expect(message).not.toHaveProperty("reasoning_content");
  });
});

describe("response", () => {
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
      Response.json({
        choices: [{ message: { role: "model", reasoning: { effort: "x" }, content: "hi" } }],
        usage: { total_tokens: 3 },
      }),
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
    const { made } = provider(() => Response.json(body), "secret");
    const error = await complete(made).catch((thrown: ProviderError) => thrown);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).message).not.toContain("secret");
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
    ["not JSON", () => new Response("<html>")],
    ["no message", () => Response.json({ choices: [] })],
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
