import { afterEach, describe, expect, jest, setSystemTime, test } from "bun:test";
import { createTestRenderer, type TestRendererSetup } from "@opentui/core/testing";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { version } from "../../package.json";
import {
  createDemoProvider,
  createMockProvider,
  ProviderError,
  type ModelProvider,
  type ModelResponse,
} from "../../src/llm/index.ts";
import { openSavedGame } from "../../src/record/index.ts";
import { createSessionFactory } from "../../src/session.ts";
import { mountApp, RENDERER_OPTIONS } from "../../src/tui/app.ts";

let setup: TestRendererSetup;
afterEach(() => setup.dispose());

async function open(
  provider: ModelProvider,
  width = 90,
  height = 24,
  retryClock?: Parameters<typeof createSessionFactory>[0]["retryClock"],
) {
  setup = await createTestRenderer({ width, height, ...RENDERER_OPTIONS });
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: { black: { provider, model: "m" } },
      maxIllegalAttempts: 3,
      ...(retryClock && { retryClock }),
    }),
  });
}

async function send(text: string) {
  await setup.mockInput.typeText(text);
  setup.mockInput.pressEnter();
}

const shows = (text: string) => setup.waitForFrame((frame) => frame.includes(text));

describe("app", () => {
  test("says once that the game is not being saved", async () => {
    setup = await createTestRenderer({ width: 90, height: 24 });
    mountApp(setup.renderer, {
      title: "test",
      newSession: createSessionFactory({
        models: { black: { provider: createDemoProvider(), model: "m" } },
        maxIllegalAttempts: 3,
        // A file where the folder should be.
        record: { directory: import.meta.path, version: "0" },
      }),
    });
    await send("e4");
    const frame = await shows("I am the offline mock");
    expect(frame.split("no longer being saved")).toHaveLength(2);
  });

  test("clears the input on a first Ctrl+C and leaves only on a second one", async () => {
    await open(createDemoProvider());
    await shows("Your move");
    await setup.mockInput.typeText("Qh5");
    setup.mockInput.pressCtrlC();
    const frame = await shows("Press Ctrl+C again to exit");
    expect(frame).not.toContain("Qh5");
    expect(setup.renderer.isDestroyed).toBe(false);

    setup.mockInput.pressCtrlC();
    await Bun.sleep(0);
    expect(setup.renderer.isDestroyed).toBe(true);
  });

  test("forgets a first Ctrl+C after 2 seconds, or once something else is typed", async () => {
    await open(createDemoProvider(), 80, 20);
    await shows("Your move");
    setup.mockInput.pressCtrlC();
    await shows("Press Ctrl+C again to exit");
    await setup.mockInput.typeText("e");
    await setup.waitForFrame((frame) => !frame.includes("again to exit"));

    jest.useFakeTimers();
    try {
      setup.mockInput.pressCtrlC();
      jest.advanceTimersByTime(2000);
      setup.mockInput.pressCtrlC();
      expect(setup.renderer.isDestroyed).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  test("hands over the game on screen as it closes, not the ones left with /new", async () => {
    setup = await createTestRenderer({ width: 90, height: 24, ...RENDERER_OPTIONS });
    const create = createSessionFactory({
      models: { black: { provider: createDemoProvider(), model: "m" } },
      maxIllegalAttempts: 3,
    });
    const created: unknown[] = [];
    const left: unknown[] = [];
    mountApp(setup.renderer, {
      title: "test",
      newSession: () => {
        const session = create();
        created.push(session);
        return session;
      },
      onLeave: (session) => left.push(session),
    });
    await send("/new");
    await send("/quit");
    await Bun.sleep(0);
    expect(left).toHaveLength(1);
    expect(left[0]).toBe(created[1]);
  });

  test("shows what happened before a game was resumed", async () => {
    setup = await createTestRenderer({ width: 90, height: 24, ...RENDERER_OPTIONS });
    const directory = mkdtempSync(join(tmpdir(), "ach-"));
    const settings = {
      models: { black: { provider: createDemoProvider(), model: "m" } },
      maxIllegalAttempts: 3,
      record: { directory, version: "0" },
    };
    const first = createSessionFactory(settings)();
    first.match.start();
    first.human?.submit("e4");
    await Bun.sleep(5);
    first.match.dispose();
    first.close?.();

    const [file = ""] = readdirSync(directory);
    const resume = openSavedGame(directory, file);
    mountApp(setup.renderer, {
      title: "test",
      newSession: createSessionFactory({ ...settings, resume }),
    });
    const frame = await shows("I am the offline mock");
    expect(frame).toContain("You  1. e4");
    expect(frame).toContain("m  1... ");
    expect(frame).toContain("Your move (white).");
    setup.renderer.destroy();
    rmSync(directory, { recursive: true });
  });

  test("plays a turn against the offline mock and starts over", async () => {
    await open(createDemoProvider());
    await shows("Your move");
    await send("e4");
    const frame = await shows("I am the offline mock");
    expect(frame).toContain("You  1. e4");
    expect(frame).toContain("m  1... ");
    expect(frame).toContain("play_move(");

    await send("/new");
    await setup.waitForFrame((next) => !next.includes("1... "));
  });

  test("copies the game as PGN and the position as FEN, also once it is over", async () => {
    const copied: string[] = [];
    setup = await createTestRenderer({ width: 90, height: 24 });
    mountApp(setup.renderer, {
      title: "test",
      newSession: createSessionFactory({
        models: { black: { provider: createDemoProvider(), model: "m" } },
        maxIllegalAttempts: 3,
      }),
      copy: (text) => {
        copied.push(text);
        return Promise.resolve("copied");
      },
    });
    await send("e4");
    await shows("I am the offline mock");
    await send("/copy fen");
    await shows("FEN copied to the clipboard.");
    expect(copied[0]).toMatch(/^[1-8a-zA-Z/]+ w KQkq /);

    await send("/resign");
    await shows("You lose by resignation");
    await send("/copy pgn");
    const frame = await shows("PGN copied to the clipboard.");
    expect(frame).toContain("You lose by resignation");
    expect(copied[1]).toContain('[BlackModel "m"]');
    expect(copied[1]).toContain("{White resigns} 0-1");
  });

  test("says when the clipboard cannot be written", async () => {
    setup = await createTestRenderer({ width: 90, height: 24 });
    mountApp(setup.renderer, {
      title: "test",
      newSession: createSessionFactory({
        models: { black: { provider: createDemoProvider(), model: "m" } },
        maxIllegalAttempts: 3,
      }),
      copy: () => Promise.reject(new Error("no clipboard")),
    });
    await send("/copy fen");
    await shows("Could not copy the FEN to the clipboard.");
  });

  test("leaves room between each command of the menu and its description", async () => {
    await open(createDemoProvider());
    await setup.mockInput.typeText("/");
    const frame = await shows("Leave ACH");
    expect(frame).toMatch(/\/copy pgn {2}Copy the game/);
    expect(frame).toMatch(/\/new {7}Start another game/);
  });

  test("explains a refused move and an unknown command", async () => {
    await open(createDemoProvider());
    await send("e5");
    await shows("Not a legal move: e5");
    await send("/draw");
    await shows("Unknown command: /draw");
  });

  test("offers the commands of the game while one is typed", async () => {
    await open(createDemoProvider());
    await setup.mockInput.typeText("/");
    const frame = await shows("Give up this one");
    expect(frame).toContain("/new");
    expect(frame).not.toContain("/pause");

    // Down to /resign, and Enter runs it.
    setup.mockInput.pressArrow("down");
    setup.mockInput.pressEnter();
    await shows("You lose by resignation");
  });

  test("keeps the board and the input in a small terminal", async () => {
    await open(createDemoProvider(), 40, 13);
    await send("e4");
    const frame = await shows("Your move");
    expect(frame).toContain("a  b  c  d  e  f  g  h");
    expect(frame).not.toContain("Tokens in");
  });

  test("shows the big board to the user with room for it, and Ctrl+T changes view", async () => {
    await open(createDemoProvider(), 100, 30);
    await send("e4");
    const board = await shows("I am the offline mock");
    expect(board).toContain("Moves");
    expect(board).toContain("Chat");
    expect(board).toMatch(/● m +│/);
    expect(board).not.toContain("● m  1...");
    expect(board).toContain("▀███▀");
    expect(board).not.toContain("play_move");

    setup.mockInput.pressKey("t", { ctrl: true });
    const transcript = await shows("play_move(");
    expect(transcript).not.toContain("▀███▀");

    // The choice holds for the next game.
    await send("/new");
    await setup.waitForFrame((frame) => !frame.includes("play_move"));
    expect(setup.captureCharFrame()).not.toContain("▀███▀");
  });

  test("keeps the column beside the big board whole while the menu is open", async () => {
    await open(createDemoProvider(), 96, 28);
    await send("e4");
    await shows("I am the offline mock");
    await setup.mockInput.typeText("/");
    const frame = await shows("Leave ACH");
    for (const text of ["Moves", "Chat", "Tokens in", "Your move (white).", "Ctrl+C quit"]) {
      expect(frame).toContain(text);
    }
  });

  test("does not let an early move swallow the next command", async () => {
    let calls = 0;
    await open({
      complete: (_, signal) =>
        new Promise((_resolve, reject) => {
          calls += 1;
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    });
    await send("e4");
    await send("d4");
    await shows("not your turn");
    await send("/new");
    await setup.waitForFrame((frame) => frame.includes("Your move"));
    expect(calls).toBe(1);
  });

  test("tells a silent model from one that is answering, with the seconds", async () => {
    let start = () => {};
    let reply: (response: ModelResponse) => void = () => {};
    setSystemTime(new Date("2026-01-01T00:00:00Z"));
    await open({
      complete: (_request, _signal, onStart) =>
        new Promise((resolve) => {
          start = () => onStart?.();
          reply = resolve;
        }),
    });
    await send("e4");
    await shows("Waiting for the model… 0 s");
    setSystemTime(new Date("2026-01-01T00:00:12Z"));
    // The clock redraws once a second.
    await Bun.sleep(1100);
    await shows("Waiting for the model… 12 s");
    start();
    await shows("Black is thinking… 12 s /");
    setSystemTime(new Date("2026-01-01T00:00:12.200Z"));
    start();
    await shows("Black is thinking… 12 s \\");
    reply({ toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e4"}' }] });
    await shows("Waiting for the model… 0 s (attempt 2 of 3)");
    setSystemTime();
  });

  test("retries after a long error without losing the input line", async () => {
    await open(
      createMockProvider([
        new ProviderError("bad_response", `HTTP 400: <html>\n${"<p>\n".repeat(40)}`, {
          permanent: true,
        }),
        { text: "back", toolCalls: [] },
        { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e5"}' }] },
        { toolCalls: [] },
      ]),
    );
    await send("e4");
    const frame = await shows("HTTP 400");
    expect(frame).toContain("8  r  n  b");
    expect(frame).toContain("Commands:");
    await send("/retry");
    await shows("play_move(e5) ✓");
  });

  test("says that it is retrying and then plays", async () => {
    const wait = Promise.withResolvers<void>();
    await open(
      createMockProvider([
        new ProviderError("network", "HTTP 503: high demand"),
        { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e5"}' }] },
        { toolCalls: [] },
      ]),
      90,
      24,
      { sleep: () => wait.promise },
    );
    await send("e4");
    expect(await shows("Retrying in")).toContain("HTTP 503: high demand");
    wait.resolve();
    await shows("play_move(e5) ✓");
  });

  test("asks for a bigger terminal and recovers", async () => {
    await open(createDemoProvider(), 30, 10);
    await shows("Enlarge the");
    setup.resize(90, 24);
    await shows("Your move");
  });

  test("shows what the model sent when it is refused", async () => {
    const call = (args: string) => ({
      toolCalls: [{ id: "1", name: "play_move", arguments: args }],
    });
    await open(
      createMockProvider([
        call('{"move":"Ke2"}'),
        call('{"san":"e5"}'),
        call('{"move":"e5"}'),
        { toolCalls: [] },
      ]),
      120,
    );
    await send("e4");
    const frame = await shows("play_move(e5) ✓");
    expect(frame).toContain("play_move(Ke2) ✗ illegal move, 2 attempts left · legal moves sent");
    expect(frame).toContain("no readable move, 1 attempt left");
  });

  test("shows the result with the figures of the model", async () => {
    await open(
      createMockProvider(
        Array.from({ length: 3 }, () => ({
          text: "no",
          toolCalls: [],
          usage: { inputTokens: 10, outputTokens: 1 },
        })),
      ),
    );
    await send("e4");
    const frame = await shows("You win by illegal attempts");
    expect(frame).toContain("Model: 3 rejected attempts, 30 tokens in, 3 out");
  });

  test.each([
    ["the panel", 90, 24],
    ["the big board", 100, 30],
  ])("moves a piece clicked on %s, and typing still works", async (_, width, height) => {
    await open(createDemoProvider(), width, height);
    await shows("Your move");
    // The first rank label and its square give where the board is drawn.
    const lines = setup.captureCharFrame().split("\n");
    const big = width >= 96;
    const size = big ? { column: 7, row: 3 } : { column: 3, row: 1 };
    const files = lines.findIndex((line) => / a +b +c +d +e /.test(line));
    const left = (lines[files] ?? "").indexOf("a") - Math.floor(size.column / 2);
    const top = files - 8 * size.row;
    const click = (file: number, rank: number) =>
      setup.mockMouse.click(left + file * size.column + 1, top + (8 - rank) * size.row);
    await click(4, 2);
    await click(4, 4);
    await shows("I am the offline mock");
    await send("d4");
    await shows("d4");
  });

  test("drops the line breaks around a comment and keeps those inside it", async () => {
    await open(
      createMockProvider([
        {
          text: "\n\nA classic.\nYour move.\n\n",
          toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e5"}' }],
        },
        { text: "\n\n", toolCalls: [] },
      ]),
    );
    await send("e4");
    const frame = await shows("✓");
    // The comment comes with the call, right under the name, with its own line break.
    expect(frame).toMatch(/● m {2}1\.\.\. e5\s.*\n.*A classic\..*\n.*Your move\./);
  });

  test("shows a technical error and resigns", async () => {
    await open(createMockProvider([new ProviderError("auth", "Cannot reach the server")]));
    await send("e4");
    await shows("Cannot reach the server");
    await send("/resign");
    await shows("You lose by resignation");
  });
});

test("shows a game between two models and takes no moves", async () => {
  setup = await createTestRenderer({ width: 90, height: 24 });
  const move = { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e4"}' }] };
  const wait = Promise.withResolvers<void>();
  const white = createMockProvider([move, { text: "gl", toolCalls: [] }]);
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: {
        white: { provider: white, model: "a" },
        black: {
          provider: {
            complete: async () => {
              await wait.promise;
              return { toolCalls: [] };
            },
          },
          model: "b",
        },
      },
      maxIllegalAttempts: 1,
    }),
  });
  await shows("gl");
  await send("/pause");
  await shows("(pausing after this turn)");
  await send("e5");
  await shows("You are watching");
  wait.resolve();
  const frame = await shows("White wins by illegal attempts");
  expect(frame).toContain("★ Wins");
  expect(frame).toContain("✗ Lost");
  expect(frame).toMatch(/Rejected +1 /);
});

test("prints the package name and version", async () => {
  setup = await createTestRenderer({ width: 10, height: 2 });
  const cli = Bun.spawn([process.execPath, "run", "src/main.ts", "--version"], { stdout: "pipe" });

  expect(await new Response(cli.stdout).text()).toBe(`agentic-chess-harness ${version}\n`);
  expect(await cli.exited).toBe(0);
});

test("watches two models in the match center, with Ctrl+T for the transcript", async () => {
  setup = await createTestRenderer({ width: 90, height: 24 });
  const model = (name: string) => ({ provider: createDemoProvider(), model: name });
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: { white: model("qwen"), black: model("gemma") },
      maxIllegalAttempts: 3,
      maxMoves: 2,
    }),
  });
  const center = await shows("No result");
  expect(center.split("= No winner")).toHaveLength(3);
  for (const text of ["qwen", "gemma", "Last move", "Game", "I am the offline mock", "1. "]) {
    expect(center).toContain(text);
  }
  expect(center).not.toContain("play_move");
  // The comments start right after the longest name.
  expect(center).toContain("qwen   “");

  setup.mockInput.pressKey("t", { ctrl: true });
  await shows("play_move(");
  // The input still takes what is typed after moving.
  await send("/new");
  await shows("play_move(");
  setup.mockInput.pressKey("t", { ctrl: true });
  await setup.mockInput.typeText("/");
  expect(await shows("Leave ACH")).toContain("Last move");
});

test.each([
  [79, 24, "play_move(", "╭─Game"],
  [106, 38, "▀", "play_move("],
])("shows two models at %ix%i", async (width, height, present, absent) => {
  setup = await createTestRenderer({ width, height, ...RENDERER_OPTIONS });
  const model = (name: string) => ({ provider: createDemoProvider(), model: name });
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: { white: model("qwen"), black: model("gemma") },
      maxIllegalAttempts: 3,
      maxMoves: 1,
    }),
  });
  const frame = await shows("No result");
  expect(frame).toContain(present);
  expect(frame).not.toContain(absent);
});

test("keeps the result in the match center after a copy", async () => {
  setup = await createTestRenderer({ width: 90, height: 24 });
  const model = (name: string) => ({ provider: createDemoProvider(), model: name });
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: { white: model("qwen"), black: model("gemma") },
      maxIllegalAttempts: 3,
      maxMoves: 1,
    }),
    copy: () => Promise.resolve("copied"),
  });
  await shows("No result");
  await send("/copy pgn");
  expect(await shows("PGN copied to the clipboard.")).toContain("No result");
});

test.each([
  [72, 24, 7],
  [79, 30, 7],
  [80, 24, 7],
  [80, 24, undefined],
])("shows the reasoning tokens of both sides at %ix%i (%p)", async (width, height, reasoning) => {
  setup = await createTestRenderer({ width, height, ...RENDERER_OPTIONS });
  const usage = {
    inputTokens: 3,
    outputTokens: 9,
    ...(reasoning !== undefined && { reasoningTokens: reasoning }),
  };
  const model = (name: string, move: string) => ({
    provider: createMockProvider([
      {
        toolCalls: [{ id: "1", name: "play_move", arguments: JSON.stringify({ move }) }],
        usage,
      },
    ]),
    model: name,
  });
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: { white: model("qwen", "e4"), black: model("gemma", "e5") },
      maxIllegalAttempts: 1,
      maxMoves: 1,
    }),
  });
  const frame = await shows("No result");
  expect(frame.match(new RegExp(`Reasoning +${reasoning ?? "–"}`, "g"))).toHaveLength(2);
});

test("shows nobody thinking once a game between two models has paused", async () => {
  setup = await createTestRenderer({ width: 90, height: 24 });
  const wait = Promise.withResolvers<void>();
  const move = { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e4"}' }] };
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: {
        white: {
          provider: {
            complete: async () => {
              await wait.promise;
              return move;
            },
          },
          model: "a",
        },
        black: { provider: createDemoProvider(), model: "b" },
      },
      maxIllegalAttempts: 1,
    }),
  });
  const thinking = await shows("● Thinking");
  expect(thinking).toContain("Waiting for a…");
  await send("/pause");
  await shows("(pausing after this turn)");
  wait.resolve();
  const frame = await shows("Type /resume");
  expect(frame).not.toContain("Thinking");
  expect(frame.match(/‖ Paused/g)).toHaveLength(2);
});

test("scrolls the remarks of the match center", async () => {
  setup = await createTestRenderer({ width: 80, height: 24 });
  const says = Array.from({ length: 20 }, (_, index) => ({
    text: `remark-${index}.`,
    toolCalls: [],
  }));
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: {
        white: { provider: createMockProvider(says), model: "a" },
        black: { provider: createDemoProvider(), model: "b" },
      },
      maxIllegalAttempts: says.length,
    }),
  });
  expect(await shows("Black wins")).not.toContain("remark-0.");
  for (let page = 0; page < 20; page++) setup.mockInput.pressKey("\x1b[5~");
  expect(await shows("remark-0.")).not.toContain("remark-19.");
  for (let page = 0; page < 20; page++) setup.mockInput.pressKey("\x1b[6~");
  await shows("remark-19.");
});

test.each([
  [136, 42, true],
  [135, 42, false],
  [136, 41, false],
])("draws the pieces beside the transcript at %ix%i: %p", async (width, height, drawn) => {
  setup = await createTestRenderer({ width, height, ...RENDERER_OPTIONS });
  const model = (name: string) => ({ provider: createDemoProvider(), model: name });
  mountApp(setup.renderer, {
    title: "test",
    newSession: createSessionFactory({
      models: { white: model("qwen"), black: model("gemma") },
      maxIllegalAttempts: 3,
      maxMoves: 1,
    }),
  });
  await shows("No result");
  setup.mockInput.pressKey("t", { ctrl: true });
  const frame = await shows("play_move(");
  expect(frame.includes("▀")).toBe(drawn);
  // Whichever board it is, the last figure under it stays on screen.
  expect(frame.match(/Reasoning/g)).toHaveLength(2);
});

describe("chat", () => {
  test("sends a message to the model and shows both sides of it", async () => {
    await open(createDemoProvider(), 100, 30);
    await setup.mockInput.typeText("hello there");
    await shows("Enter: send message");
    setup.mockInput.pressEnter();
    const board = await shows("I only play.");
    expect(board).toMatch(/● You .*\n.*hello there/);
    expect(board).toMatch(/● m .*\n.*I am the offline mock\. I only play\./);

    setup.mockInput.pressKey("t", { ctrl: true });
    const transcript = await shows("play");
    expect(transcript).toContain("hello there");
  });

  /** A model that plays e5 and comments on it, then answers each message with its number. */
  const talker = () =>
    createMockProvider([
      {
        text: "Here I go.",
        toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e5"}' }],
      },
      { toolCalls: [] },
      ...Array.from({ length: 12 }, (_, index) => ({ text: `answer-${index}.`, toolCalls: [] })),
    ]);

  test("keeps the whole conversation beside the big board, and scrolls it", async () => {
    await open(talker(), 96, 28);
    await send("e4");
    const moved = await shows("Here I go.");
    expect(moved).toContain("● m");
    expect(moved).not.toContain("1... e5");
    expect(moved).not.toContain("play_move");

    for (let index = 0; index < 12; index++) {
      await send(`question ${index}`);
      await shows(`answer-${index}.`);
    }
    expect(setup.captureCharFrame()).not.toContain("Here I go.");
    for (let page = 0; page < 20; page++) setup.mockInput.pressKey("\x1b[5~");
    expect(await shows("Here I go.")).not.toContain("answer-11.");

    // A new line brings the end back.
    await send("e9");
    await shows("answer-11.");
  });

  test("shows a reply apart from the turn that follows it, in both views", async () => {
    let answer: (response: ModelResponse) => void = () => {};
    const waiting = new Promise<ModelResponse>((resolve) => {
      answer = resolve;
    });
    let requests = 0;
    await open(
      {
        complete: () => {
          requests += 1;
          if (requests === 1) return waiting;
          return Promise.resolve(
            requests === 2
              ? { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"Nf6"}' }] }
              : { text: "Your turn.", toolCalls: [] },
          );
        },
      },
      100,
      30,
    );
    await send("Here we go");
    await send("d4");
    answer({ text: "Go!", toolCalls: [] });
    const board = await shows("Your turn.");
    expect(board).toMatch(/● m .*\n.*Go!.*\n.*│ +│.*\n.*● m .*\n.*Your turn\./);

    setup.mockInput.pressKey("t", { ctrl: true });
    const transcript = await shows("play_move(");
    expect(transcript).toMatch(
      /● m .*\n {2}Go! .*\n {2}.*\n● m {2}1\.\.\. Nf6 .*\n {2}⎿ play_move/,
    );
  });

  test("indents every line of a long message, wrapped ones too", async () => {
    await open(
      createMockProvider([
        {
          text: `${"word ".repeat(20)}end.`,
          toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e5"}' }],
        },
        { toolCalls: [] },
      ]),
      100,
      30,
    );
    await send("e4");
    const frame = await shows("end.");
    const lines = frame.split("\n").filter((line) => /word|end\./.test(line));
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line).toMatch(/│ {3}(word|end)/);
  });

  test("still takes what is typed after a click on the conversation", async () => {
    await open(talker(), 100, 30);
    await send("e4");
    await shows("Here I go.");
    await setup.mockMouse.click(70, 8);
    await send("hello");
    await shows("answer-0.");
  });

  test("shows the latest moves and keeps the counters on one line with room", async () => {
    await open(createDemoProvider(), 130, 30);
    for (const move of ["a3", "b3", "c3", "d3", "e3"]) {
      await send(move);
      await shows("Your move");
      await setup.waitForFrame((frame) => frame.includes(` ${move} `));
    }
    const frame = await shows(" 5.");
    expect(frame).not.toContain(" 1.   a3");
    expect(frame).toMatch(/Move 6 · Rejected 0 · Tokens in .* out /);
  });

  test("says that Enter moves when the text is written like a move", async () => {
    await open(createDemoProvider());
    await setup.mockInput.typeText("Nf9");
    await shows("Enter: move");
    setup.mockInput.pressEnter();
    await shows("Not a legal move: Nf9");
  });

  test("sends a move as text with /say", async () => {
    await open(createDemoProvider());
    await send("/say e4");
    const frame = await shows("I only play.");
    expect(frame).not.toContain("You  1. e4");
  });
});

describe("app, playing black", () => {
  async function openBlack(width = 90, height = 24) {
    setup = await createTestRenderer({ width, height });
    mountApp(setup.renderer, {
      title: "test",
      newSession: createSessionFactory({
        models: { white: { provider: createDemoProvider(), model: "m" } },
        maxIllegalAttempts: 3,
      }),
      copy: (text) => {
        copied = text;
        return Promise.resolve("copied");
      },
    });
  }
  let copied = "";

  test("lets the model open, and shows the board from the side of the user", async () => {
    await openBlack();
    const frame = await shows("Your move (black).");
    expect(frame).toContain("m  1. ");
    expect(frame).toContain("play_move(");
    expect(frame).toContain("h  g  f  e  d  c  b  a");
    // Black's own pieces are at the bottom, with its king on the left of its queen.
    expect(frame).toMatch(/8 {2}r {2}n {2}b {2}k {2}q {2}b {2}n {2}r/);
    expect(frame.indexOf("8  r  n")).toBeGreaterThan(frame.indexOf("m  White"));
  });

  test("plays, talks, resigns and starts over as Black", async () => {
    await openBlack();
    await shows("Your move (black).");
    await send("e5");
    await shows("You  1... e5");
    await shows("Your move (black).");
    await send("good luck");
    await shows("I only play.");
    await send("/resign");
    await shows("You lose by resignation");
    await send("/copy pgn");
    await shows("PGN copied");
    expect(copied).toContain('[White "m"]');
    expect(copied).toContain('[Black "Human"]');
    expect(copied).toContain("{Black resigns} 1-0");

    await send("/new");
    await shows("Your move (black).");
  });

  test("shows the big board from the side of the user", async () => {
    await openBlack(100, 30);
    const frame = await shows("Your move (black).");
    expect(frame).toContain("h      g      f      e      d      c      b      a");
    expect(frame.indexOf("m  White")).toBeLessThan(frame.indexOf("You  Black"));
    expect(frame).toContain("Tokens in");
  });
});
