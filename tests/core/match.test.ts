import { describe, expect, test } from "bun:test";
import {
  createGame,
  createHumanPlayer,
  createMatch,
  type Match,
  type MatchEvent,
  type Player,
  type Turn,
} from "../../src/core/index.ts";

/** Lets pending promise callbacks run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A player that keeps its turns open so the test can drive them. */
function manualPlayer() {
  const turns: { turn: Turn; signal: AbortSignal; end: () => void; fail: (e: Error) => void }[] =
    [];
  const player: Player = {
    takeTurn: (turn, signal) =>
      new Promise((end, fail) => {
        turns.push({ turn, signal, end, fail });
      }),
  };
  const last = () => {
    const current = turns.at(-1);
    if (!current) throw new Error("No turn yet");
    return current;
  };
  return { player, turns, last };
}

function setup(maxIllegalAttempts = {}, fen?: string) {
  const white = manualPlayer();
  const black = manualPlayer();
  const match = createMatch(createGame({ maxIllegalAttempts, ...(fen && { fen }) }), {
    white: white.player,
    black: black.player,
  });
  const events: MatchEvent[] = [];
  match.subscribe((event) => events.push(event));
  match.start();
  return { match, white, black, events };
}

const comments = (events: MatchEvent[]) => events.filter((event) => event.type === "comment");

describe("turns", () => {
  test("passes the turn only when the player finishes, so it can comment after moving", async () => {
    const { match, white, black, events } = setup();
    white.last().turn.play("e4");
    expect(match.snapshot().game.turn).toBe("black");
    expect(white.last().turn.over).toBe(false);
    white.last().turn.comment("Your move.");
    expect(black.turns).toHaveLength(0);

    white.last().end();
    await flush();
    expect(black.turns).toHaveLength(1);
    expect(comments(events)).toEqual([{ type: "comment", color: "white", text: "Your move." }]);
  });

  test("a second move in the same turn is refused and ends the turn", () => {
    const { match, white } = setup();
    white.last().turn.play("e4");
    expect(white.last().turn.play("e5")).toEqual({ status: "rejected", reason: "turn_over" });
    expect(white.last().turn.over).toBe(true);
    expect(match.snapshot().game.history).toHaveLength(1);
  });

  test("reports rejections and the forfeit", async () => {
    const { match, white, events } = setup({ white: 2 });
    white.last().turn.play("e5");
    white.last().turn.miss();
    expect(white.last().turn.over).toBe(true);
    expect(match.snapshot()).toMatchObject({ game: { status: "finished" } });
    expect(events.filter((event) => event.type === "rejected")).toHaveLength(2);

    white.last().end();
    await flush();
    expect(match.snapshot().error).toBeUndefined();
    expect(white.turns).toHaveLength(1);
  });
});

describe("errors", () => {
  test("pauses on a technical error and retries the same turn", async () => {
    const { match, white } = setup({ white: 3 });
    white.last().turn.play("e5");
    white.last().fail(new Error("network"));
    await flush();
    expect(match.snapshot()).toMatchObject({ game: { illegalAttempts: 1 } });
    expect(match.snapshot().error?.message).toBe("network");

    match.retry();
    expect(white.turns).toHaveLength(2);
    expect(match.snapshot()).toMatchObject({ thinking: "white" });
    expect(match.snapshot().error).toBeUndefined();
  });

  test("retries the pending turn of a paused match and stays paused", async () => {
    const { match, white, black } = setup();
    white.last().fail(new Error("network"));
    await flush();
    match.pause();

    match.retry();
    expect(white.turns).toHaveLength(2);
    expect(match.snapshot()).toMatchObject({ thinking: "white", paused: true });

    white.last().turn.play("e4");
    white.last().end();
    await flush();
    expect(black.turns).toHaveLength(0);
    expect(match.snapshot().paused).toBe(true);
  });

  test("keeps the move when the player fails after it, and reports the error", async () => {
    const { match, white, black, events } = setup();
    white.last().turn.play("e4");
    white.last().fail(new Error("network"));
    await flush();
    expect(match.snapshot().error).toBeUndefined();
    expect(events).toContainEqual({
      type: "late_error",
      color: "white",
      error: new Error("network"),
    });
    expect(black.turns).toHaveLength(1);
  });

  test("treats a turn without a move as an error", async () => {
    const { match, white } = setup();
    white.last().end();
    await flush();
    expect(match.snapshot().error).toBeInstanceOf(Error);
  });

  test("treats a synchronous throw as an error", async () => {
    const player: Player = {
      takeTurn() {
        throw new Error("boom");
      },
    };
    const match = createMatch(createGame(), { white: player, black: player });
    match.start();
    await flush();
    expect(match.snapshot().error?.message).toBe("boom");
  });
});

describe("cancellation", () => {
  test.each<[string, (match: Match) => void]>([
    ["resigning", (match) => match.resign("white")],
    ["disposing", (match) => match.dispose()],
  ])("%s aborts the turn and ignores late answers", async (_name, cancel) => {
    const { match, white, black, events } = setup();
    const late = white.last();
    cancel(match);
    expect(late.signal.aborted).toBe(true);
    const seen = events.length;

    expect(late.turn.play("e4")).toEqual({ status: "rejected", reason: "turn_over" });
    late.turn.comment("too late");
    late.end();
    await flush();

    expect(match.snapshot().game.history).toHaveLength(0);
    expect(events).toHaveLength(seen);
    expect(black.turns).toHaveLength(0);
  });
});

describe("human player", () => {
  test("holds the turn until an accepted move", async () => {
    const human = createHumanPlayer();
    const black = manualPlayer();
    const match = createMatch(createGame(), { white: human, black: black.player });
    expect(human.submit("e4")).toBeUndefined();
    match.start();

    expect(human.submit("e5")).toMatchObject({ status: "rejected" });
    await flush();
    expect(match.snapshot().thinking).toBe("white");
    expect(human.submit("e4")).toMatchObject({ status: "accepted" });
    expect(human.submit("d4")).toBeUndefined();
    await flush();
    expect(black.turns).toHaveLength(1);
  });

  test("stops accepting moves when the match is disposed", () => {
    const human = createHumanPlayer();
    const match = createMatch(createGame(), { white: human, black: human });
    match.start();
    match.dispose();
    expect(human.submit("e4")).toBeUndefined();
  });
});

describe("lifecycle", () => {
  test("start and retry do nothing while a turn is running", () => {
    const { match, white } = setup();
    match.start();
    match.retry();
    expect(white.turns).toHaveLength(1);
  });

  test("emits the accepted move", () => {
    const { white, events } = setup();
    white.last().turn.play("e4");
    expect(events).toContainEqual({
      type: "move",
      color: "white",
      move: { san: "e4", uci: "e2e4" },
    });
  });

  test("says who is thinking while a player closes its turn", () => {
    const { match, white } = setup();
    white.last().turn.play("e4");
    expect(match.snapshot()).toMatchObject({ thinking: "white", game: { turn: "black" } });
  });

  test("gives no further turn after checkmate", async () => {
    const { match, white, black } = setup({}, "7k/8/6K1/8/8/8/8/R7 w - - 0 1");
    white.last().turn.play("Ra8");
    white.last().end();
    await flush();
    expect(match.snapshot().error).toBeUndefined();
    expect(match.snapshot().thinking).toBeUndefined();
    expect(black.turns).toHaveLength(0);
  });

  test("resigning during the closing comment aborts it", async () => {
    const { match, white, black } = setup();
    white.last().turn.play("e4");
    match.resign("black");
    expect(white.last().signal.aborted).toBe(true);
    white.last().end();
    await flush();
    expect(black.turns).toHaveLength(0);
  });

  test("resigning while paused clears the error", async () => {
    const { match, white } = setup();
    white.last().fail(new Error("network"));
    await flush();
    match.resign("white");
    expect(match.snapshot().error).toBeUndefined();
  });

  test("a listener that disposes on the first event aborts the turn", () => {
    const white = manualPlayer();
    const match = createMatch(createGame(), { white: white.player, black: white.player });
    match.subscribe(() => match.dispose());
    match.start();
    expect(white.last().signal.aborted).toBe(true);
  });

  test("a throwing listener does not stop the match", () => {
    const white = manualPlayer();
    const failures: unknown[] = [];
    const match = createMatch(
      createGame(),
      { white: white.player, black: white.player },
      { onListenerError: (thrown) => failures.push(thrown) },
    );
    match.subscribe(() => {
      throw new Error("render");
    });
    match.start();
    expect(white.last().turn.play("e4")).toMatchObject({ status: "accepted" });
    expect(failures.length).toBeGreaterThan(0);
  });

  test("an already cancelled signal rejects the human turn", async () => {
    const human = createHumanPlayer();
    const controller = new AbortController();
    controller.abort();
    const { white } = setup();
    const taken = human.takeTurn(white.last().turn, controller.signal);
    expect(await taken.catch((reason: Error) => reason.message)).toBe("Turn cancelled");
    expect(human.submit("e4")).toBeUndefined();
  });
});

describe("listeners", () => {
  test("can submit the human move on the first event", () => {
    const human = createHumanPlayer();
    const match = createMatch(createGame(), { white: human, black: manualPlayer().player });
    let result: unknown;
    const stop = match.subscribe(() => {
      stop();
      result = human.submit("e4");
    });
    match.start();
    expect(result).toMatchObject({ status: "accepted" });
  });

  test("can resubscribe during an event without being called again for it", () => {
    const { match, white } = setup();
    let calls = 0;
    const listener = () => {
      calls += 1;
      stop();
      if (calls < 100) stop = match.subscribe(listener);
    };
    let stop = match.subscribe(listener);
    white.last().turn.comment("hello");
    expect(calls).toBe(1);
  });

  test("get nothing after unsubscribing, disposing or subscribing late", () => {
    const { match, white } = setup();
    let calls = 0;
    const count = () => {
      calls += 1;
    };
    match.subscribe(count)();
    white.last().turn.comment("a");
    match.subscribe(count);
    match.dispose();
    match.subscribe(count);
    match.retry();
    match.resign("white");
    expect(calls).toBe(0);
    expect(white.turns).toHaveLength(1);
  });

  test("a finished match ignores resignation, and its turn is over", () => {
    const { match, white, events } = setup({ white: 1 });
    white.last().turn.miss();
    const seen = events.length;
    match.resign("black");
    expect(white.last().turn.miss()).toEqual({ status: "rejected", reason: "turn_over" });
    expect(match.snapshot().thinking).toBeUndefined();
    expect(events.slice(seen).map((event) => event.type)).toEqual(["update"]);
  });

  test("an expired turn is over", async () => {
    const { white } = setup();
    const first = white.last();
    first.fail(new Error("network"));
    await flush();
    expect(first.turn.over).toBe(true);
  });
});

describe("activity", () => {
  test("shows what the running turn reported and forgets it with the turn", async () => {
    const { match, white, events } = setup();
    expect(match.snapshot()).not.toHaveProperty("activity");
    const { turn } = white.last();
    turn.report("waiting");
    turn.report("thinking");
    expect(match.snapshot().activity).toBe("thinking");
    expect(events.at(-1)).toEqual({ type: "activity", color: "white", activity: "thinking" });

    turn.play("e4");
    white.last().end();
    await flush();
    expect(match.snapshot()).not.toHaveProperty("activity");
    turn.report("thinking");
    expect(match.snapshot()).not.toHaveProperty("activity");
  });
});

test("gives no turn while paused", async () => {
  const white = createHumanPlayer();
  const black = createHumanPlayer();
  const match = createMatch(createGame(), { white, black });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  match.start();
  match.pause();
  white.submit("e4");
  await settle();
  expect(match.snapshot()).toMatchObject({ paused: true });
  expect(match.snapshot().thinking).toBeUndefined();
  expect(black.submit("e5")).toBeUndefined();

  match.resume();
  expect(match.snapshot().thinking).toBe("black");
  match.dispose();
});

describe("a player that moves as soon as its opponent has", () => {
  function open() {
    const white = manualPlayer();
    const black = createHumanPlayer();
    const match = createMatch(createGame(), { white: white.player, black });
    const events: MatchEvent[] = [];
    match.subscribe((event) => events.push(event));
    match.start();
    return { match, white, black, events };
  }

  test("moves while the opponent closes its turn, which keeps its next one waiting", async () => {
    const { match, white, black, events } = open();
    white.last().turn.play("e4");
    expect(match.snapshot()).toMatchObject({ thinking: "white", game: { turn: "black" } });

    expect(black.submit("e5")?.status).toBe("accepted");
    await flush();
    expect(white.turns).toHaveLength(1);
    white.last().turn.comment("Your move.");
    expect(comments(events)).toEqual([
      { type: "comment", color: "white", text: "Your move.", closing: true },
    ]);

    white.last().end();
    await flush();
    expect(white.turns).toHaveLength(2);
  });

  test("keeps its turn when the opponent fails to close its own", async () => {
    const { match, white, black, events } = open();
    white.last().turn.play("e4");
    white.last().fail(new Error("network"));
    await flush();
    expect(events.some((event) => event.type === "late_error")).toBe(true);
    expect(match.snapshot().thinking).toBe("black");
    expect(black.submit("e5")?.status).toBe("accepted");
    await flush();
    expect(white.turns).toHaveLength(2);
  });

  test("cancels both turns on a resignation", () => {
    const { match, white, black } = open();
    white.last().turn.play("e4");
    match.resign("black");
    expect(white.last().signal.aborted).toBe(true);
    expect(black.submit("e5")).toBeUndefined();
  });
});
