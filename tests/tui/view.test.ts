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
});
