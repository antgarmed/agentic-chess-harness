import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMockProvider, type Message, type ModelProvider } from "../../src/llm/index.ts";
import { lockGame, openSavedGame, ResumeError } from "../../src/record/index.ts";
import { createSessionFactory, type SessionSettings } from "../../src/session.ts";
import type { Session } from "../../src/tui/session.ts";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "ach-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function open(models: SessionSettings["models"], extra: Partial<SessionSettings> = {}): Session {
  const session = createSessionFactory({
    models,
    maxIllegalAttempts: 3,
    record: { directory, version: "1" },
    ...extra,
  })();
  session.match.start();
  return session;
}

const black = (provider: ModelProvider) => ({ black: { provider, model: "m" } });
const settle = () => Bun.sleep(5);

function leave(session: Session) {
  session.match.dispose();
  session.close?.();
}

const file = () => readdirSync(directory).find((name) => name.endsWith(".jsonl")) ?? "";
const text = () => readFileSync(join(directory, file()), "utf8");

const call = (id: string, move: string) => ({
  id,
  name: "play_move",
  arguments: JSON.stringify({ move }),
});
const move = (id: string, san: string) => ({ toolCalls: [call(id, san)] });
const done = { text: "Done.", toolCalls: [], usage: { inputTokens: 5, outputTokens: 2 } };

/** Answers nothing until the request is cancelled. */
const silent: ModelProvider = {
  complete: (_, signal) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")));
    }),
};

/** Every call of the conversation is followed by its result, as the APIs require. */
function unanswered(messages: readonly Message[]): string[] {
  const results = new Set(messages.flatMap((m) => (m.role === "tool" ? [m.toolCallId] : [])));
  return messages.flatMap((m) =>
    m.role === "assistant" ? m.toolCalls.map(({ id }) => id).filter((id) => !results.has(id)) : [],
  );
}

describe("resuming a game", () => {
  test("goes on with the position, the conversation, the tokens and the file", async () => {
    const first = createMockProvider([move("1", "e5"), done]);
    const session = open(black(first));
    session.human?.submit("e4");
    await settle();
    const { fen, history } = session.match.snapshot().game;
    leave(session);

    const saved = openSavedGame(directory, file());
    const second = createMockProvider([move("2", "Nc6"), done]);
    const resumed = open(black(second), { resume: saved });

    expect(resumed.match.snapshot().game).toMatchObject({ fen, history });
    expect(resumed.usage("black")).toEqual({ inputTokens: 5, outputTokens: 2 });
    expect(resumed.past?.map(({ type }) => type)).toEqual(["move", "move", "comment"]);
    expect(second.requests).toHaveLength(0);

    resumed.human?.submit("Nf3");
    await settle();
    const sent = second.requests[0]?.messages ?? [];
    expect(sent.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
    ]);
    expect(second.requests[0]?.turnStart).toBe(5);
    leave(resumed);

    expect(readdirSync(directory)).toHaveLength(1);
    expect(text()).toContain('"type":"game_resumed"');
    expect(text().match(/"tools":/g)).toHaveLength(1);
    // And what was added can be resumed too.
    const again = openSavedGame(directory, file());
    expect(again.game.snapshot().history).toHaveLength(4);
    expect(again.usage.black).toEqual({ inputTokens: 10, outputTokens: 4 });
    again.release();
  });

  test("asks again for a turn that was left, with the attempts already used", async () => {
    let requests = 0;
    const session = open(
      black({
        complete: (request, signal, onProgress) =>
          requests++ === 0
            ? createMockProvider([move("1", "Ke7")]).complete(request, signal, onProgress)
            : silent.complete(request, signal),
      }),
    );
    session.human?.submit("e4");
    await settle();
    leave(session);

    const provider = createMockProvider([move("2", "e5"), done]);
    const resumed = open(black(provider), { resume: openSavedGame(directory, file()) });
    expect(resumed.match.snapshot().game.illegalAttempts).toBe(1);
    await settle();

    const turns = provider.requests[0]?.messages.filter((m) => m.role === "user") ?? [];
    expect(turns).toHaveLength(1);
    expect(resumed.match.snapshot().game.history).toHaveLength(2);
    leave(resumed);
  });

  test("gives a result to the calls whose result was never sent", async () => {
    // Accepting the first closes the turn, so nothing else is sent.
    const session = open(
      black(
        createMockProvider([{ toolCalls: [call("1", "e5"), call("2", "d5"), call("3", "c5")] }]),
      ),
    );
    session.human?.submit("e4");
    await settle();
    leave(session);

    const provider = createMockProvider([move("4", "Nc6"), done]);
    const resumed = open(black(provider), { resume: openSavedGame(directory, file()) });
    resumed.human?.submit("Nf3");
    await settle();

    const sent = provider.requests[0]?.messages ?? [];
    expect(unanswered(sent)).toEqual([]);
    expect(sent.find((m) => m.role === "tool")?.content).toContain('"status":"accepted"');
    leave(resumed);
  });

  test("gives back a game in which the user plays black", async () => {
    const white = (provider: ModelProvider) => ({ white: { provider, model: "m" } });
    const session = open(white(createMockProvider([move("1", "e4"), done])));
    await settle();
    leave(session);

    const resumed = open(white(createMockProvider([])), {
      resume: openSavedGame(directory, file()),
    });
    expect(resumed.human?.color).toBe("black");
    expect(resumed.human?.submit("e5")?.status).toBe("accepted");
    leave(resumed);
  });

  test("leaves two models paused until /resume", async () => {
    const both = (white: ModelProvider, black: ModelProvider) => ({
      white: { provider: white, model: "a" },
      black: { provider: black, model: "b" },
    });
    const session = open(both(createMockProvider([move("1", "e4"), done]), silent), {
      maxMoves: 10,
    });
    await settle();
    leave(session);

    const provider = createMockProvider([move("2", "e5"), done]);
    const resumed = open(both(silent, provider), {
      maxMoves: 10,
      resume: openSavedGame(directory, file()),
    });
    await settle();
    expect(resumed.match.snapshot().paused).toBeTrue();
    expect(provider.requests).toHaveLength(0);

    resumed.match.resume();
    await settle();
    expect(provider.requests.length).toBeGreaterThan(0);
    leave(resumed);
  });

  test("drops a line that was cut off", async () => {
    const session = open(black(createMockProvider([move("1", "e5"), done])));
    session.human?.submit("e4");
    await settle();
    leave(session);
    appendFileSync(join(directory, file()), '{"type":"move_pl');

    const resumed = open(black(silent), { resume: openSavedGame(directory, file()) });
    leave(resumed);
    for (const line of text().trimEnd().split("\n"))
      expect(() => void JSON.parse(line)).not.toThrow();
  });

  test("has an id to resume it with only while it is saved and unfinished", async () => {
    const session = open(black(silent));
    expect(session.resumeId?.()).toBeUndefined();
    session.human?.submit("e4");
    expect(`${session.resumeId?.()}.jsonl`).toBe(file());
    session.match.resign("white");
    expect(session.resumeId?.()).toBeUndefined();
    leave(session);

    const unsaved = open(black(silent), { record: { directory: import.meta.path, version: "1" } });
    unsaved.human?.submit("e4");
    await settle();
    expect(unsaved.resumeId?.()).toBeUndefined();
    leave(unsaved);
  });

  test("is refused while the game is open, and allowed once it is left", () => {
    const session = open(black(silent));
    session.human?.submit("e4");
    expect(() => openSavedGame(directory, file())).toThrow("open in another ach");
    leave(session);
    openSavedGame(directory, file()).release();
    expect(readdirSync(directory)).toEqual([file()]);
  });

  test("takes over the lock of a process that is gone", () => {
    const path = join(directory, "game.jsonl");
    const gone = Bun.spawnSync([process.execPath, "-e", ""]).pid;
    writeFileSync(`${path}.lock`, String(gone));
    lockGame(path)();
    expect(existsSync(`${path}.lock`)).toBeFalse();
  });

  test("is refused for a finished game", async () => {
    const session = open(black(silent));
    session.human?.submit("e4");
    await settle();
    session.match.resign("white");
    leave(session);
    expect(() => openSavedGame(directory, file())).toThrow("The game is over");
    expect(readdirSync(directory)).toEqual([file()]);
  });

  test.each(["nothing", "../secret", "a/b"])("is refused for the id %p", (id) => {
    expect(() => openSavedGame(directory, id)).toThrow(ResumeError);
  });

  test("is refused for a file that is not a game", () => {
    writeFileSync(join(directory, "bad.jsonl"), '{"type":"chat"}\n');
    expect(() => openSavedGame(directory, "bad")).toThrow(ResumeError);
    expect(readdirSync(directory)).toEqual(["bad.jsonl"]);
  });
});

describe("resuming a game with query tools", () => {
  const query = { id: "q", name: "get_legal_moves", arguments: "{}" };
  const models = (provider: ModelProvider) => ({
    black: { provider, model: "m", tools: ["get_legal_moves" as const] },
  });

  test("brings back the answer no request has shown yet, and the query", async () => {
    let asked = 0;
    // Asks once and never gets to send the answer.
    const provider: ModelProvider = {
      complete: (request, signal) =>
        asked++ === 0 ? Promise.resolve({ toolCalls: [query] }) : silent.complete(request, signal),
    };
    const first = open(models(provider));
    first.match.snapshot();
    first.human?.submit("e4");
    await settle();
    leave(first);
    // Without the request that carried the answer.
    const path = join(directory, file());
    const lines = text().split("\n");
    const at = lines.findIndex((line) => line.includes('"type":"tool_call"'));
    expect(at).toBeGreaterThan(0);
    writeFileSync(path, `${lines.slice(0, at + 1).join("\n")}\n`);

    const saved = openSavedGame(directory, file());
    saved.release();
    expect(saved.header.black).toMatchObject({ tools: ["get_legal_moves"], maxToolQueries: 10 });
    expect(saved.events.filter((event) => event.type === "query")).toHaveLength(1);
    const messages = saved.conversations.black?.messages ?? [];
    expect(unanswered(messages)).toEqual([]);
    expect(messages.at(-1)).toMatchObject({ role: "tool", toolCallId: "q" });
    expect((messages.at(-1) as { content: string }).content).toContain('"legal_moves"');
  });
});
