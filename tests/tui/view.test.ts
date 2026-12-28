import { describe, expect, test } from "bun:test";
import { createMockProvider, type ModelProvider } from "../../src/llm/index.ts";
import { createSessionFactory } from "../../src/session.ts";
import { createGameView } from "../../src/tui/view.ts";

const silent: ModelProvider = { complete: () => new Promise(() => {}) };

function open(provider: ModelProvider, now?: () => number) {
  const session = createSessionFactory({
    models: { black: { provider, model: "m" } },
    maxIllegalAttempts: 3,
  })();
  const view = createGameView(session, now);
  session.match.subscribe((event) => view.handle(event));
  session.match.start();
  const actions = { newGame: () => {}, quit: () => {}, copy: () => {} };
  return { session, view, send: (text: string) => view.submit(text, actions) };
}

describe("game view", () => {
  test("counts the seconds of a request with its own clock", async () => {
    let time = 5_000;
    const { session, view, send } = open(silent, () => time);
    send("e4");
    // The move reaches the match on the next tick, and only then the model is asked.
    await Bun.sleep(0);
    time += 12_000;
    expect(view.status()).toBe("Waiting for the model… 12 s");
    session.match.dispose();
  });

  test("names only the commands of the game", () => {
    const { session, view, send } = open(createMockProvider([]));
    expect(view.help).toBe(
      "Type a move (e4, Nf3, O-O) or a message. Commands: /new /resign /say /retry /copy pgn /copy fen /quit",
    );
    send("/pause");
    expect(view.status()).toBe(`Unknown command: /pause. ${view.help}`);
    session.match.dispose();
  });

  test("moves the picked piece, counting no attempt for a square it cannot reach", async () => {
    const { session, view } = open(silent);
    view.click("e2");
    expect(view.figures().picked).toEqual({ selected: "e2" });
    // Another piece of the user takes the pick.
    view.click("g1");
    expect(view.figures().picked).toEqual({ selected: "g1" });
    view.click("g1");
    expect(view.figures().picked).toEqual({});
    view.click("e2");
    view.click("e5");
    expect(view.figures().picked).toEqual({});
    expect(session.match.snapshot().game).toMatchObject({ history: [], illegalAttempts: 0 });
    view.click("e2");
    view.click("e4");
    await Bun.sleep(0);
    expect(view.figures().moves).toEqual(["e4"]);
    // Not the user's turn any more: a piece can be picked, not moved.
    view.click("d2");
    view.click("d4");
    expect(view.figures().picked).toEqual({ selected: "d2" });
    expect(view.figures().moves).toEqual(["e4"]);
    session.match.dispose();
  });

  test("asks which piece a pawn becomes", async () => {
    // Each move, and the answer to its result.
    const reply = (move: string) => [
      { toolCalls: [{ id: move, name: "play_move", arguments: JSON.stringify({ move }) }] },
      { toolCalls: [] },
    ];
    const { session, view } = open(createMockProvider(["g5", "Nf6", "a6", "a5"].flatMap(reply)));
    const move = async (from: string, to: string) => {
      view.click(from);
      view.click(to);
      await Bun.sleep(5);
    };
    await move("h2", "h4");
    await move("h4", "g5");
    await move("g5", "f6");
    await move("f6", "e7");
    await move("e7", "d8");
    expect(view.figures().picked.choices).toMatchObject([
      { square: "d8", piece: "Q" },
      { square: "d7", piece: "N" },
      { square: "d6", piece: "R" },
      { square: "d5", piece: "B" },
    ]);
    expect(view.status()).toBe("Click the new piece, or elsewhere to cancel.");
    view.click("a1");
    expect(view.figures().picked).toEqual({});
    await move("e7", "d8");
    view.click("d7");
    expect(view.figures().moves.at(-1)).toBe("exd8=N");
    session.match.dispose();
  });
});

test("lets the user move while the model still writes, and keeps what it says with its move", async () => {
  const think = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let requests = 0;
  const { session, view } = open({
    async complete() {
      requests++;
      if (requests === 1) {
        await think.promise;
        return { toolCalls: [{ id: "1", name: "play_move", arguments: '{"move":"e5"}' }] };
      }
      if (requests === 2) {
        await finish.promise;
        return { text: "Done with e5.", toolCalls: [] };
      }
      return new Promise(() => {});
    },
  });
  view.click("e2");
  view.click("e4");
  await Bun.sleep(5);

  // A piece can be picked while the model thinks, and stays picked as it moves.
  view.click("d2");
  view.click("d4");
  expect(view.status()).toBe("It is not your turn yet.");
  think.resolve();
  await Bun.sleep(5);
  expect(view.figures().picked).toEqual({ selected: "d2" });
  expect(view.status()).toBe("Your move (white). Black is finishing its turn…");

  view.click("d4");
  expect(view.figures().moves).toEqual(["e4", "e5", "d4"]);
  finish.resolve();
  await Bun.sleep(5);
  const lines = view.transcript().map((line) => line.map(({ text }) => text).join(""));
  const said = lines.indexOf("  Done with e5.");
  expect(said).toBeGreaterThan(-1);
  expect(said).toBeLessThan(lines.findIndex((line) => line.includes("2. d4")));
  session.match.dispose();
});

test("shows each query and counts them", async () => {
  const query = { id: "q", name: "get_attackers", arguments: '{"square":"e4"}' };
  const script = createMockProvider([{ toolCalls: [query] }]);
  let requests = 0;
  const session = createSessionFactory({
    models: {
      black: {
        // Asks once and then keeps thinking.
        provider: {
          complete: (request, signal) =>
            requests++ === 0 ? script.complete(request, signal) : silent.complete(request, signal),
        },
        model: "m",
        tools: ["get_attackers"],
      },
    },
    maxIllegalAttempts: 3,
  })();
  const view = createGameView(session, () => 0);
  session.match.subscribe((event) => view.handle(event));
  session.match.start();
  view.submit("e4", { newGame: () => {}, quit: () => {}, copy: () => {} });
  await Bun.sleep(5);
  const lines = view.transcript().map((line) => line.map(({ text }) => text).join(""));
  expect(lines).toContain("  ⎿ get_attackers(e4) → white: none · black: none");
  expect(view.status()).toBe("Waiting for the model… 0 s · 1 query");
  session.match.dispose();
});
