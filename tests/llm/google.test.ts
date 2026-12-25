import { describe, expect, test } from "bun:test";
import {
  createGoogleProvider,
  type ModelRequest,
  type ProviderError,
  type ReasoningRetention,
} from "../../src/llm/index.ts";
import { events } from "./sse.ts";

const request: ModelRequest = {
  model: "gemini-3-flash-preview",
  messages: [
    { role: "system", content: "rules" },
    { role: "user", content: "turn" },
  ],
  tools: [{ name: "play_move", description: "d", parameters: { type: "object" } }],
};

const signal = new AbortController().signal;

function provider(
  answer: unknown,
  options: {
    status?: number;
    preserveReasoning?: ReasoningRetention;
  } = {},
) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const made = createGoogleProvider({
    apiKey: "secret",
    timeoutMs: 1000,
    ...(options.preserveReasoning !== undefined && {
      preserveReasoning: options.preserveReasoning,
    }),
    fetch: (url, init) => {
      sent.push({
        url,
        headers: new Headers(init.headers),
        body: JSON.parse(init.body as string) as Record<string, unknown>,
      });
      return Promise.resolve(
        options.status ? Response.json(answer, { status: options.status }) : events([answer]),
      );
    },
  });
  return { made, sent };
}

const moved = {
  candidates: [
    {
      finishReason: "STOP",
      content: {
        role: "model",
        parts: [
          { text: "why", thought: true },
          { functionCall: { name: "play_move", args: { move: "e5" } }, thoughtSignature: "sig" },
        ],
      },
    },
  ],
  usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
};

/** The model turn that the second request sends back. */
async function replayed(preserveReasoning?: ReasoningRetention, turnStart?: number) {
  const { made, sent } = provider(
    moved,
    preserveReasoning === undefined ? {} : { preserveReasoning },
  );
  const first = await made.complete(request, signal);
  const call = first.toolCalls[0];
  if (!call) throw new Error("no call");
  await made.complete(
    {
      ...request,
      ...(turnStart !== undefined && { turnStart }),
      messages: [
        ...request.messages,
        { role: "assistant", toolCalls: first.toolCalls, providerData: first.providerData },
        { role: "tool", toolCallId: call.id, content: "r" },
      ],
    },
    signal,
  );
  return (sent[1]?.body["contents"] as { role: string; parts: unknown[] }[])[1];
}

describe("google", () => {
  test("uses the native API and reads the answer", async () => {
    const { made, sent } = provider(moved);
    const response = await made.complete(request, signal);

    expect(sent[0]?.url).toEndWith(
      "/v1beta/models/gemini-3-flash-preview:streamGenerateContent?alt=sse",
    );
    expect(sent[0]?.headers.get("x-goog-api-key")).toBe("secret");
    expect(response.text).toBeUndefined();
    expect(response.toolCalls[0]).toMatchObject({
      name: "play_move",
      arguments: '{"move":"e5"}',
    });
    expect(response.usage).toEqual({ inputTokens: 3, outputTokens: 2 });
  });

  test("counts the thoughts as output tokens and tells them apart", async () => {
    const usageMetadata = { ...moved.usageMetadata, thoughtsTokenCount: 5 };
    const { made } = provider({ ...moved, usageMetadata });

    expect((await made.complete(request, signal)).usage).toEqual({
      inputTokens: 3,
      outputTokens: 7,
      reasoningTokens: 5,
    });
  });

  test("asks only models that think for their thoughts", async () => {
    const { made, sent } = provider(moved);
    for (const model of ["gemma-4-31b-it", "gemma-3-27b-it"]) {
      await made.complete({ ...request, model }, signal);
    }
    const configs = sent.map(({ body }) => body["generationConfig"]);
    expect(configs[0]).toMatchObject({ thinkingConfig: { includeThoughts: true } });
    expect(configs[1]).not.toHaveProperty("thinkingConfig");
  });

  test("asks for the reasoning effort as a thinking level", async () => {
    const { made, sent } = provider(moved);
    await made.complete({ ...request, reasoningEffort: "low" }, signal);
    expect(sent[0]?.body["generationConfig"]).toMatchObject({
      thinkingConfig: { includeThoughts: true, thinkingLevel: "low" },
    });
  });

  test("sends the reasoning and the signature back", async () => {
    expect((await replayed())?.parts).toMatchObject([
      { text: "why", thought: true },
      { functionCall: { name: "play_move" }, thoughtSignature: "sig" },
    ]);
  });

  test("keeps the signature when the reasoning is turned off", async () => {
    const turn = await replayed("off");
    expect(turn?.parts).toHaveLength(1);
    expect(turn?.parts[0]).toMatchObject({ thoughtSignature: "sig" });
  });

  test("keeps only the signature of an earlier turn", async () => {
    const turn = await replayed(undefined, 4);
    expect(turn?.parts).toHaveLength(1);
    expect(turn?.parts[0]).toMatchObject({ thoughtSignature: "sig" });
  });

  test("does not send back an empty answer", async () => {
    const { made, sent } = provider({
      candidates: [{ finishReason: "STOP", content: { role: "model", parts: [] } }],
    });
    const empty = await made.complete(request, signal);
    expect(empty.toolCalls).toEqual([]);
    await made.complete(
      {
        ...request,
        messages: [
          ...request.messages,
          { role: "assistant", toolCalls: [], providerData: empty.providerData },
          { role: "user", content: "notice" },
        ],
      },
      signal,
    );
    const contents = sent[1]?.body["contents"] as { role: string }[];
    expect(contents.map((turn) => turn.role)).toEqual(["user", "user"]);
  });

  test("counts a malformed call as an answer of the model", async () => {
    const { made } = provider({ candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] });
    expect((await made.complete(request, signal)).toolCalls).toEqual([]);
  });

  test.each([
    ["an error inside a successful answer", { error: { message: "secret down" } }],
    ["a blocked prompt", { promptFeedback: { blockReason: "SAFETY" } }],
    ["no candidates", {}],
    ["a blocked answer", { candidates: [{ finishReason: "SAFETY" }] }],
    ["an empty answer with a fault", { candidates: [{ finishReason: "MALFORMED_RESPONSE" }] }],
    ["a cut off answer", { candidates: [{ finishReason: "MAX_TOKENS" }] }],
  ])("treats %s as technical", async (_, answer) => {
    const { made } = provider(answer);
    const error = await made.complete(request, signal).catch((thrown: ProviderError) => thrown);
    expect(error).toMatchObject({ name: "ProviderError", code: "bad_response" });
    expect((error as ProviderError).message).not.toContain("secret");
  });

  test("reports a wrong key as such", async () => {
    const body = { error: { message: "bad", details: [{ reason: "API_KEY_INVALID" }] } };
    const { made } = provider(body, { status: 400 });
    expect(await made.complete(request, signal).catch((error: ProviderError) => error.code)).toBe(
      "auth",
    );
  });

  test("maps HTTP errors and keeps the key out of them", async () => {
    const { made } = provider({ error: { message: "bad key secret" } }, { status: 401 });
    expect(
      await made
        .complete(request, signal)
        .catch((error: ProviderError) => [error.code, error.message]),
    ).toEqual(["auth", "HTTP 401: bad key [redacted]"]);
  });
});
