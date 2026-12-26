import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createMockProvider,
  createOpenAiCompatibleProvider,
  ProviderError,
  type ModelProvider,
} from "../../src/llm/index.ts";
import { createSessionFactory } from "../../src/session.ts";
import type { Session } from "../../src/tui/session.ts";
import { trickle } from "../llm/sse.ts";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "ach-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function open(provider: ModelProvider, folder = join(directory, "games")): Session {
  const session = createSessionFactory({
    models: { black: { provider, model: "m", connection: { name: "test" } } },
    maxIllegalAttempts: 3,
    record: { directory: folder, version: "1.2.3" },
  })();
  session.match.start();
  return session;
}

/** Lets the model answer. */
const settle = () => Bun.sleep(5);

function files(): string[] {
  try {
    // A game being written also has its lock beside it.
    return readdirSync(join(directory, "games")).filter((name) => name.endsWith(".jsonl"));
  } catch {
    return [];
  }
}

function lines(): Record<string, unknown>[] {
  const [file = "", ...others] = files();
  expect(others).toEqual([]);
  const text = readFileSync(join(directory, "games", file), "utf8");
  expect(text).toEndWith("\n");
  return text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const types = () => lines().map((line) => line["type"]);

const move = (id: string, text: string) => ({
  toolCalls: [{ id, name: "play_move", arguments: JSON.stringify({ move: text }) }],
});

const waiting: ModelProvider = {
  complete: (_, signal) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")));
    }),
};

describe("game file", () => {
  test("is not created for an untouched game, a refused move or a resignation", async () => {
    const session = open(createMockProvider([]));
    session.human?.submit("e5");
    session.match.resign("white");
    await settle();
    expect(files()).toEqual([]);
  });

  test("records what the model received and answered, in order", async () => {
    const session = open(
      createMockProvider([
        { ...move("1", "Ke2"), providerData: [{ type: "reasoning", text: "hmm" }] },
        move("2", "e5"),
        { text: "Your move.", toolCalls: [], usage: { inputTokens: 7, outputTokens: 2 } },
        { toolCalls: [{ id: "3", name: "play_move", arguments: '{"move":"Nc6"}' }] },
        { toolCalls: [] },
      ]),
    );
    session.human?.submit("e4");
    await settle();
    session.human?.submit("Nf3");
    await settle();

    expect(files()[0]).toMatch(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ-[0-9a-f]{4}\.jsonl$/);
    expect(types()).toEqual([
      "game_started",
      "move_played",
      "model_request",
      "model_response",
      "move_rejected",
      "model_request",
      "model_response",
      "move_played",
      "model_request",
      "model_response",
      "comment",
      "move_played",
      "model_request",
      "model_response",
      "move_played",
      "model_request",
      "model_response",
    ]);

    const all = lines();
    expect(all.every((line) => !Number.isNaN(Date.parse(line["time"] as string)))).toBeTrue();
    expect(all[0]).toMatchObject({
      v: 1,
      version: "1.2.3",
      fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      black: {
        type: "llm",
        model: "m",
        provider: { name: "test" },
        maxIllegalAttempts: 3,
        detailedRejections: true,
      },
    });
    expect(all[1]).toMatchObject({ color: "white", san: "e4", uci: "e2e4" });
    expect(all[3]).toMatchObject({
      toolCalls: [{ arguments: '{"move":"Ke2"}' }],
      providerData: [{ type: "reasoning", text: "hmm" }],
    });
    expect(all[4]).toMatchObject({
      color: "black",
      input: "Ke2",
      reason: "illegal_move",
      attemptsLeft: 2,
    });
    // What the model is told on the rejection.
    const [told] = (all[5] as { messages: { content: string }[] }).messages;
    expect(JSON.parse(told?.content ?? "")).toMatchObject({ move: "Ke2" });
    expect(told?.content).toContain('"board"');

    // Each request holds only what is new, and never an answer that has its own line.
    const requests = all.filter((line) => line["type"] === "model_request") as unknown as {
      messages: { role: string }[];
      tools?: unknown;
    }[];
    expect(requests.map((line) => line.messages.map((message) => message.role))).toEqual([
      ["system", "user"],
      ["tool"],
      ["tool"],
      ["user"],
      ["tool"],
    ]);
    expect(requests.map((line) => line.tools !== undefined)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(all[9]).toMatchObject({ usage: { inputTokens: 7, outputTokens: 2 } });
    expect(session.recordingError()).toBeUndefined();
  });

  test("records the result", async () => {
    const session = open(createMockProvider([{ toolCalls: [] }, move("1", "x"), move("2", "y")]));
    session.human?.submit("e4");
    await settle();
    expect(lines().at(-1)).toMatchObject({
      type: "game_finished",
      outcome: { kind: "illegal_attempts", winner: "white" },
    });
    expect(types().filter((type) => type === "game_finished")).toHaveLength(1);
  });

  test("records provider errors and the retry", async () => {
    const session = open(
      createMockProvider([
        // Permanent, so that it pauses instead of being retried.
        new ProviderError("rate_limit", "HTTP 429: slow down", { permanent: true }),
        move("1", "e5"),
        { toolCalls: [] },
      ]),
    );
    session.human?.submit("e4");
    await settle();
    expect(lines().at(-1)).toMatchObject({
      type: "model_error",
      code: "rate_limit",
      message: "HTTP 429: slow down",
    });
    session.match.retry();
    await settle();
    expect(lines()[4]).toMatchObject({ type: "model_request", messages: [] });
    expect(types()).toContain("move_played");
  });

  test("records a cancelled request at once, and only once", async () => {
    const session = open(waiting);
    session.human?.submit("e4");
    await settle();
    session.match.dispose();
    expect(lines().at(-1)).toMatchObject({ type: "model_error", code: "cancelled" });
    await settle();
    expect(types().filter((type) => type === "model_error")).toHaveLength(1);
  });

  test("never holds the API key, even when the server echoes it", async () => {
    const apiKey = "sk-secret-123";
    const session = open(
      createOpenAiCompatibleProvider({
        baseUrl: "http://server.test/v1",
        apiKey,
        timeoutMs: 1000,
        fetch: () => Promise.resolve(new Response(`bad key ${apiKey}`, { status: 401 })),
      }),
    );
    session.human?.submit("e4");
    await settle();
    expect(types()).toContain("model_error");
    expect(JSON.stringify(lines())).not.toContain(apiKey);
  });

  test("leaves the game playable when it cannot be written", async () => {
    const folder = join(directory, "not-a-folder");
    writeFileSync(folder, "");
    const session = open(createMockProvider([move("1", "e5"), { toolCalls: [] }]), folder);
    session.human?.submit("e4");
    await settle();
    expect(session.recordingError()).toBeInstanceOf(Error);
    expect(session.match.snapshot().game.history.map((played) => played.san)).toEqual(["e4", "e5"]);
  });
});

describe("game file lines", () => {
  test("hold only the fields of their type", async () => {
    const answer = { ...move("1", "e5"), internal: "not part of the format" };
    open(createMockProvider([answer, { toolCalls: [] }])).human?.submit("e4");
    await settle();
    const response = lines().find((line) => line["type"] === "model_response") ?? {};
    expect(Object.keys(response)).toEqual(["type", "time", "color", "toolCalls", "ms"]);
  });
});

describe("streamed answers", () => {
  const event = (delta: object, finish?: string) =>
    `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;
  const call = {
    index: 0,
    id: "1",
    function: { name: "play_move", arguments: '{"move":"e5"}' },
  };

  /** A game against a server that answers every request as `respond` says. */
  function play(respond: () => Response, timeoutMs = 5000) {
    const session = open(
      createOpenAiCompatibleProvider({
        baseUrl: "http://host/v1",
        timeoutMs,
        fetch: () => Promise.resolve(respond()),
      }),
    );
    const activity: string[] = [];
    session.match.subscribe((happened) => {
      if (happened.type === "activity") activity.push(happened.activity);
    });
    session.human?.submit("e4");
    return { session, activity };
  }

  const logged = (type: string) => lines().find((line) => line["type"] === type);

  /** Waits for the line instead of a fixed time, which a slow machine can overrun. */
  async function untilLogged(type: string): Promise<void> {
    while (!logged(type)) await Bun.sleep(5);
  }

  test("are saved whole, with their reasoning, and still report progress", async () => {
    const pieces = [
      event({ reasoning: "Sici" }),
      event({ reasoning: "lian." }),
      event({ tool_calls: [call] }, "tool_calls"),
      "data: [DONE]\n\n",
    ];
    const { activity } = play(() => trickle(pieces, 1));
    await untilLogged("model_response");

    expect(activity.slice(0, 3)).toEqual(["waiting", "thinking", "thinking"]);
    expect(logged("model_response")).toMatchObject({
      providerData: [
        { type: "reasoning", text: "Sicilian." },
        { type: "tool-call", name: "play_move" },
      ],
      toolCalls: [{ name: "play_move", arguments: '{"move":"e5"}' }],
    });
  });

  test("that stop are saved as a timeout", async () => {
    play(() => trickle([event({ reasoning: "hm" })], 1), 200);
    await Bun.sleep(500);
    expect(logged("model_error")).toMatchObject({
      code: "timeout",
      message: "The answer stopped for 0.2 s",
    });
    expect(types()).not.toContain("model_response");
  });

  test("that are cut off are saved as such, without the move", async () => {
    play(() => trickle([event({ tool_calls: [call] })], 1, true));
    await untilLogged("model_error");
    expect(logged("model_error")).toMatchObject({ code: "network" });
    expect(types()).not.toContain("model_response");
    expect(types().filter((type) => type === "move_played")).toHaveLength(1);
  });

  test("that are interrupted by the user are saved as cancelled, once", async () => {
    const { session } = play(() => trickle([event({ reasoning: "hm" })], 1));
    await Bun.sleep(50);
    session.match.resign("white");
    await Bun.sleep(50);
    expect(types().slice(-3)).toEqual(["model_request", "model_error", "game_finished"]);
    expect(logged("model_error")).toMatchObject({ code: "cancelled" });
  });
});
