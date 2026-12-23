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

function setup(maxIllegalAttempts = {}) {
  const white = manualPlayer();
  const black = manualPlayer();
  const match = createMatch(createGame({ maxIllegalAttempts }), {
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
    expect(match.snapshot()).toMatchObject({ thinking: false, game: { status: "finished" } });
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
    expect(match.snapshot()).toMatchObject({ thinking: false, game: { illegalAttempts: 1 } });
    expect(match.snapshot().error?.message).toBe("network");

    match.retry();
    expect(white.turns).toHaveLength(2);
    expect(match.snapshot()).toMatchObject({ thinking: true });
    expect(match.snapshot().error).toBeUndefined();
  });

  test("keeps the move when the player fails after it", async () => {
    const { match, white, black } = setup();
    white.last().turn.play("e4");
    white.last().fail(new Error("network"));
    await flush();
    expect(match.snapshot().error).toBeUndefined();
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
    expect(match.snapshot().thinking).toBe(true);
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
